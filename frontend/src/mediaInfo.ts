/**
 * Qualidade e áudio do que está tocando. O navegador não informa as faixas de áudio de um MP4/MKV, então elas são lidas
 * do cabeçalho do arquivo, com poucos pedidos pequenos (Range) — o vídeo em si não é baixado.
 */
export type AudioInfo = { lang?: string; name?: string; codec?: string; channels?: number }

// ---------- textos ----------

/** "1080p", "4K"… pela largura quando há: um filme em 1920×800 é 1080p, não 800p. */
export function shortResolution(w: number, h: number) {
  if (w >= 3200 || h >= 1700) return '4K'
  if (w >= 2400 || h >= 1300) return '1440p'
  if (w >= 1800 || h >= 1000) return '1080p'
  if (w >= 1200 || h >= 700) return '720p'
  return `${h}p`
}

export function channelsLabel(n?: number) {
  if (!n) return ''
  return n === 1 ? 'Mono' : n === 2 ? 'Estéreo' : n === 6 ? '5.1' : n === 8 ? '7.1' : `${n} canais`
}

/** Nome comum do codec, a partir do código do HLS/MP4 ("mp4a.40.2") ou do MKV ("A_AAC"). */
export function audioCodecLabel(codec?: string) {
  const c = (codec ?? '').toLowerCase()
  if (!c) return ''
  if (/^(mp4a\.(69|6b|40\.34)|mp3|\.mp3|a_mpeg\/l3)/.test(c)) return 'MP3'
  if (/^(mp4a|a_aac)/.test(c)) return 'AAC'
  if (/^(ec-3|a_eac3)/.test(c)) return 'Dolby Digital+'
  if (/^(ac-3|a_ac3)/.test(c)) return 'Dolby Digital'
  if (/^(dts|a_dts)/.test(c)) return 'DTS'
  if (/^(mlpa|a_truehd)/.test(c)) return 'Dolby TrueHD'
  if (/^(opus|a_opus)/.test(c)) return 'Opus'
  if (/^(flac|a_flac)/.test(c)) return 'FLAC'
  if (/^a_vorbis/.test(c)) return 'Vorbis'
  return codec!.replace(/^A_/, '')
}

export function langLabel(code?: string) {
  if (!code || /^(und|mis|zxx|mul|qaa)/i.test(code)) return ''
  try {
    const n = new Intl.DisplayNames(['pt-BR'], { type: 'language', fallback: 'none' }).of(code)
    return n ? n[0].toUpperCase() + n.slice(1) : code
  } catch { return code }
}

/** "Português · 5.1 · Dolby Digital"; vazio quando nada é conhecido. */
export function audioLabel(a: AudioInfo) {
  const lang = langLabel(a.lang)
  const name = a.name && a.name.toLowerCase() !== a.lang?.toLowerCase() && a.name.toLowerCase() !== lang.toLowerCase() ? a.name : ''
  return [lang, name, channelsLabel(a.channels), audioCodecLabel(a.codec)].filter(Boolean).join(' · ')
}

/** `false` só para os formatos que costumam ficar mudos no navegador (Dolby, DTS) e que este não toca. */
export function canPlayAudio(codec?: string) {
  const label = audioCodecLabel(codec)
  const mime = label === 'Dolby Digital' ? 'ac-3' : label === 'Dolby Digital+' ? 'ec-3' : label === 'DTS' ? 'dtsc' : label === 'Dolby TrueHD' ? 'mlpa' : ''
  return !mime || document.createElement('video').canPlayType(`audio/mp4; codecs="${mime}"`) !== ''
}

// ---------- leitura do arquivo ----------

const CHUNK = 64 * 1024
const MAX_REQUESTS = 24

/** Lê trechos do arquivo por Range, em blocos de 64 KB guardados em memória. */
class Reader {
  private blocks = new Map<number, Uint8Array>()
  private requests = 0
  private url: string
  private signal: AbortSignal
  size = Infinity
  constructor(url: string, signal: AbortSignal) { this.url = url; this.signal = signal }

  private async block(n: number): Promise<Uint8Array> {
    const have = this.blocks.get(n)
    if (have) return have
    if (++this.requests > MAX_REQUESTS) throw new Error('cabeçalho espalhado demais')
    const from = n * CHUNK
    const ctl = new AbortController()
    const stop = () => ctl.abort()
    this.signal.addEventListener('abort', stop, { once: true })
    try {
      if (this.signal.aborted) throw new Error('cancelado')
      const res = await fetch(this.url, { headers: { Range: `bytes=${from}-${from + CHUNK - 1}` }, signal: ctl.signal })
      // sem suporte a Range o servidor manda o arquivo inteiro: desiste antes de baixar
      if (res.status !== 206) { ctl.abort(); throw new Error('servidor sem Range') }
      const total = Number(res.headers.get('Content-Range')?.split('/')[1])
      if (total > 0) this.size = total
      const data = new Uint8Array(await res.arrayBuffer())
      this.blocks.set(n, data)
      return data
    } finally { this.signal.removeEventListener('abort', stop) }
  }

  /** Até `len` bytes a partir de `pos` (menos no fim do arquivo). */
  async read(pos: number, len: number): Promise<DataView> {
    const out = new Uint8Array(len)
    let got = 0
    while (got < len && pos + got < this.size) {
      const at = pos + got
      const b = await this.block(Math.floor(at / CHUNK))
      const part = b.subarray(at % CHUNK, (at % CHUNK) + len - got)
      if (!part.length) break
      out.set(part, got)
      got += part.length
    }
    return new DataView(out.buffer, 0, got)
  }
}

const text = (v: DataView, at: number, len: number) => new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset + at, len)).replace(/\0+$/, '')

// ---------- MP4 ----------

type Box = { type: string; start: number; end: number }

async function boxes(r: Reader, from: number, to: number, until?: string): Promise<Box[]> {
  const out: Box[] = []
  for (let pos = from; pos + 8 <= Math.min(to, r.size) && out.length < 200;) {
    const h = await r.read(pos, 16)
    if (h.byteLength < 8) break
    let size = h.getUint32(0), head = 8
    const type = text(h, 4, 4)
    if (size === 1 && h.byteLength >= 16) { size = Number(h.getBigUint64(8)); head = 16 }
    const end = size === 0 ? Math.min(to, r.size) : pos + size
    if (end < pos + head) break
    out.push({ type, start: pos + head, end })
    if (type === until) break
    pos = end
  }
  return out
}

async function child(r: Reader, parent: Box | undefined, ...path: string[]): Promise<Box | undefined> {
  let b = parent
  for (const type of path) {
    if (!b) return undefined
    b = (await boxes(r, b.start, b.end, type)).find((x) => x.type === type)
  }
  return b
}

const AC3_CHANNELS = [2, 1, 2, 3, 3, 4, 4, 5]
const AAC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 8]

/** Canais de verdade: o campo do MP4 costuma dizer 2 mesmo em áudio 5.1; o certo está na configuração do codec. */
function codecConfig(type: string, v: DataView): { codec?: string; channels?: number } {
  if (type === 'dac3' && v.byteLength >= 3) {
    const n = (v.getUint8(0) << 16) | (v.getUint8(1) << 8) | v.getUint8(2)
    return { channels: AC3_CHANNELS[(n >> 11) & 7] + ((n >> 10) & 1) }
  }
  if (type === 'dec3' && v.byteLength >= 4) {
    const n = v.getUint8(3)
    return { channels: AC3_CHANNELS[(n >> 1) & 7] + (n & 1) }
  }
  if (type === 'esds') {
    let p = 4
    while (p < v.byteLength) {
      const tag = v.getUint8(p++)
      let len = 0, b = 0
      do { if (p >= v.byteLength) return {}; b = v.getUint8(p++); len = (len << 7) | (b & 0x7f) } while (b & 0x80)
      if (tag === 3) { // descritor externo: ID, flags e campos opcionais; os de dentro vêm em seguida
        if (p + 3 > v.byteLength) return {}
        const flags = v.getUint8(p + 2)
        p += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + v.getUint8(p + 3 + (flags & 0x80 ? 2 : 0)) : 0) + (flags & 0x20 ? 2 : 0)
      } else if (tag === 4) {
        if (p >= v.byteLength) return {}
        const oti = v.getUint8(p)
        if (oti === 0x69 || oti === 0x6b) return { codec: 'mp3' }
        if (oti === 0xa5) return { codec: 'ac-3' }
        if (oti === 0xa6) return { codec: 'ec-3' }
        p += 13
      } else if (tag === 5) {
        if (len < 2 || p + 2 > v.byteLength) return {}
        const n = (v.getUint8(p) << 8) | v.getUint8(p + 1)
        if (n >> 11 === 31 || ((n >> 7) & 15) === 15) return {} // formas estendidas: fica o valor do MP4
        return { channels: AAC_CHANNELS[(n >> 3) & 15] || undefined }
      } else p += len
    }
  }
  return {}
}

async function readMp4(r: Reader): Promise<AudioInfo[]> {
  const moov = (await boxes(r, 0, Infinity, 'moov')).find((b) => b.type === 'moov')
  if (!moov) return []
  const out: AudioInfo[] = []
  for (const trak of (await boxes(r, moov.start, moov.end)).filter((b) => b.type === 'trak')) {
    const mdia = await child(r, trak, 'mdia')
    if (!mdia) continue
    const parts = await boxes(r, mdia.start, mdia.end, 'minf')
    const part = (t: string) => parts.find((b) => b.type === t)
    const hdlr = part('hdlr'), mdhd = part('mdhd')
    if (!hdlr || text(await r.read(hdlr.start, 12), 8, 4) !== 'soun') continue
    const a: AudioInfo = {}
    if (mdhd) {
      const v = await r.read(mdhd.start, 36)
      const code = v.getUint16(v.getUint8(0) === 1 ? 32 : 20)
      if (code >= 0x400) a.lang = [10, 5, 0].map((s) => String.fromCharCode(((code >> s) & 31) + 0x60)).join('')
    }
    const stsd = await child(r, part('minf'), 'stbl', 'stsd')
    const entry = stsd && (await boxes(r, stsd.start + 8, stsd.end))[0]
    if (entry) {
      const v = await r.read(entry.start, 28)
      a.codec = entry.type
      a.channels = v.getUint16(16) || undefined
      const version = v.getUint16(8) // QuickTime: versões 1 e 2 têm campos a mais
      const inner = await boxes(r, entry.start + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0), entry.end)
      const wave = inner.find((b) => b.type === 'wave')
      if (wave) inner.push(...await boxes(r, wave.start, wave.end))
      const cfg = inner.find((b) => ['esds', 'dac3', 'dec3'].includes(b.type))
      if (cfg) {
        const real = codecConfig(cfg.type, await r.read(cfg.start, Math.min(cfg.end - cfg.start, 256)))
        a.codec = real.codec ?? a.codec
        a.channels = real.channels ?? a.channels
      }
    }
    out.push(a)
  }
  return out
}

// ---------- MKV / WebM ----------

type El = { id: number; start: number; end: number }

/** Um elemento EBML: identificador e tamanho têm comprimento variável, dado pelos zeros à esquerda do primeiro byte. */
function element(v: DataView, at: number, base: number): El | undefined {
  if (at >= v.byteLength) return undefined
  const idLen = Math.clz32(v.getUint8(at)) - 23
  if (idLen > 4 || at + idLen >= v.byteLength) return undefined
  let id = 0
  for (let i = 0; i < idLen; i++) id = id * 256 + v.getUint8(at + i)
  const p = at + idLen
  const len = Math.clz32(v.getUint8(p)) - 23
  if (len > 8 || p + len > v.byteLength) return undefined
  let size = v.getUint8(p) & (0xff >> len), unknown = size === 0xff >> len
  for (let i = 1; i < len; i++) { const b = v.getUint8(p + i); size = size * 256 + b; if (b !== 0xff) unknown = false }
  const start = base + p + len
  return { id, start, end: unknown ? Infinity : start + size }
}

function elements(v: DataView): El[] {
  const out: El[] = []
  for (let at = 0; at < v.byteLength;) {
    const e = element(v, at, 0)
    if (!e || e.end > v.byteLength) break
    out.push(e)
    at = e.end
  }
  return out
}

const sub = (v: DataView, e: El) => new DataView(v.buffer, v.byteOffset + e.start, e.end - e.start)
const uint = (v: DataView) => { let n = 0; for (let i = 0; i < v.byteLength; i++) n = n * 256 + v.getUint8(i); return n }

async function readMkv(r: Reader): Promise<AudioInfo[]> {
  const ebml = element(await r.read(0, 12), 0, 0)
  const segment = ebml && element(await r.read(ebml.end, 12), 0, ebml.end)
  if (!segment) return []
  for (let pos = segment.start, n = 0; pos < Math.min(segment.end, r.size) && n < 50; n++) {
    const e = element(await r.read(pos, 12), 0, pos)
    if (!e || e.id === 0x1f43b675) return [] // chegou ao vídeo (Cluster) sem achar as faixas
    if (e.id !== 0x1654ae6b) { pos = e.end; continue }
    const tracks = await r.read(e.start, Math.min(e.end - e.start, 512 * 1024))
    const out: AudioInfo[] = []
    for (const t of elements(tracks).filter((x) => x.id === 0xae)) {
      const v = sub(tracks, t), f = elements(v)
      const get = (id: number) => { const x = f.find((y) => y.id === id); return x && sub(v, x) }
      const str = (id: number) => { const x = get(id); return x ? text(x, 0, x.byteLength) : undefined }
      const type = get(0x83)
      if (!type || uint(type) !== 2) continue
      const audio = get(0xe1)
      const ch = audio && elements(audio).find((x) => x.id === 0x9f)
      // sem o campo, o padrão do Matroska é inglês; na prática quer dizer "não informado"
      out.push({ codec: str(0x86), lang: str(0x22b59d) ?? str(0x22b59c), name: str(0x536e), channels: ch ? uint(sub(audio!, ch)) : 1 })
    }
    return out
  }
  return []
}

/** Faixas de áudio de um arquivo MP4/MKV/WebM; lista vazia quando não dá para saber. */
export async function readAudioTracks(url: string, signal: AbortSignal): Promise<AudioInfo[]> {
  try {
    const r = new Reader(url, signal)
    const head = await r.read(0, 12)
    if (head.byteLength < 12) return []
    return head.getUint32(0) === 0x1a45dfa3 ? await readMkv(r) : text(head, 4, 4) === 'ftyp' ? await readMp4(r) : []
  } catch { return [] }
}
