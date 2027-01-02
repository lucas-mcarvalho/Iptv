import { useCallback, useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import { Captions, Heart, List, Loader2, RotateCcw, RotateCw, Maximize, Minimize, PictureInPicture2, Pause, Play, RefreshCw, Settings, SkipBack, SkipForward, Tv, Volume2, VolumeX } from 'lucide-react'
import type { Channel, LiveChannel } from '../api'
import { hm, look, nowOf, optionLabel, pct } from '../lib'
import { LiveBadge, NumberTile, Progress } from './Cards'
import type { BestList } from '../state/useBest'
import { audioLabel, canPlayAudio, channelsLabel, langLabel, readAudioTracks, shortResolution, type AudioInfo } from '../mediaInfo'

type Level = { index: number; label: string }

function fmt(t: number) {
  if (!isFinite(t) || t < 0) t = 0
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60)
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0')
}

// aceita 90, 1:30 ou 1:02:30
function parseTime(txt: string): number | undefined {
  const p = txt.trim().split(':').map(Number)
  if (!p.length || p.length > 3 || p.some((n) => !isFinite(n) || n < 0)) return undefined
  return p.reduce((acc, n) => acc * 60 + n, 0)
}

/** SRT → WebVTT (vírgula dos milissegundos vira ponto; o resto é igual). */
function toVtt(text: string) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r/g, '')
  if (/^WEBVTT/.test(t.trimStart())) return t
  return 'WEBVTT\n\n' + t.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2')
}

/** Lê o arquivo como UTF-8; se não for, como Windows-1252 (comum em legendas .srt brasileiras). */
async function readSubtitle(file: File) {
  const buf = await file.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { return new TextDecoder('windows-1252').decode(buf) }
}

type Sub = { key: string; label: string }

/** Faixas de áudio do próprio navegador: só o Safari as oferece; nos outros, o arquivo toca sempre a mesma faixa. */
type NativeAudio = { length: number; [i: number]: { enabled: boolean; language: string; label: string } }
const nativeAudio = (v: HTMLVideoElement | null) => (v as unknown as { audioTracks?: NativeAudio } | null)?.audioTracks

/** Motivo da falha ao abrir a playlist do canal; o proxy repassa o status do servidor de origem. */
function manifestError(details: string, status?: number) {
  if (details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR) return 'O servidor respondeu, mas não em um formato que o navegador toca.'
  if (status === 401 || status === 403) return `O servidor deste canal recusou o acesso (erro ${status}).`
  if (status === 404 || status === 410) return `Este canal saiu do ar ou mudou de endereço (erro ${status}).`
  return 'O servidor deste canal não respondeu. Listas públicas mudam e falham com frequência.'
}

/** Ao vivo, sem imagem por esse tempo: o canal caiu. Antes disso, o player insiste na mesma lista. */
const DOWN = 20_000

/** Quando o último vídeo começou a abrir: trocas seguidas de canal esperam um pouco, para não abrir os que só passaram. */
let lastOpen = 0

const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

/** Canal ao vivo: número e programa sobre o vídeo e, em tela cheia, a lista de canais que abre à esquerda. */
export type LiveInfo = { current: LiveChannel; list: LiveChannel[]; now: number; onPick: (c: LiveChannel) => void; best: BestList }

export default function LivePlayer({ channel, favorite, onFavorite, onPrev, onNext, startAt, onProgress, live }: {
  channel: Channel
  favorite: boolean
  onFavorite: () => void
  onPrev?: () => void
  onNext?: () => void
  /** Segundo em que filmes e episódios começam (continuar de onde parou). */
  startAt?: number
  /** Onde o vídeo parou: chamado a cada 15 s tocando, ao pausar, no fim e ao trocar/fechar. */
  onProgress?: (channel: Channel, position: number, duration: number) => void
  live?: LiveInfo
}) {
  const box = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const hls = useRef<Hls>()
  const hideTimer = useRef<number>()
  const menuOpen = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string>()
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [showUi, setShowUi] = useState(true)
  const [fs, setFs] = useState(false)
  const [fake, setFake] = useState(false)
  const [levels, setLevels] = useState<Level[]>([])
  const [level, setLevel] = useState(-1)
  const [menu, setMenu] = useState(false)
  // o que está tocando agora: tamanho do vídeo e faixas de áudio (do HLS, ou lidas do arquivo)
  const [res, setRes] = useState('')
  const [audios, setAudios] = useState<AudioInfo[]>([])
  const [audio, setAudio] = useState(0)
  const [canPickAudio, setCanPickAudio] = useState(false)
  // legendas: faixas do HLS, faixas embutidas no vídeo e arquivos carregados pelo usuário
  const [subs, setSubs] = useState<Sub[]>([])
  const [sub, setSub] = useState('off')
  const [ccMenu, setCcMenu] = useState(false)
  const files = useRef<HTMLTrackElement[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const [tries, setTries] = useState(0)
  // filme/série (arquivo ou HLS com fim definido) tem duração e permite pular; canal ao vivo não
  const [vod, setVod] = useState(false)
  const [cur, setCur] = useState(0)
  const [dur, setDur] = useState(0)
  const [goto, setGoto] = useState<string | null>(null)
  const [drawer, setDrawer] = useState(false)
  const touch = coarse()
  const expanded = fs || fake

  // com várias listas, quem decide o que fazer quando o canal falha é a busca pela melhor
  const best = live?.best
  const many = (best?.options.length ?? 0) > 1
  const bestRef = useRef(best)
  bestRef.current = best
  const fail = useCallback((why: string) => { if (!bestRef.current?.failed()) setErr(why) }, [])

  menuOpen.current = menu || ccMenu || drawer
  const startRef = useRef(startAt)
  startRef.current = startAt
  const progressRef = useRef(onProgress)
  progressRef.current = onProgress

  const poke = useCallback(() => {
    setShowUi(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => { if (!menuOpen.current) setShowUi(false) }, 3500)
  }, [])

  // reprodução: HLS pelo hls.js (ou nativo no Safari); filmes e séries (MP4) direto na tag de vídeo
  useEffect(() => {
    const v = video.current
    if (!v) return
    setErr(undefined); setLoading(true); setPlaying(false); setLevels([]); setLevel(-1); setVod(channel.direct && !channel.hls); setCur(0); setDur(0); setGoto(null)
    if (!channel.playUrl) return // ainda procurando a melhor lista
    let h: Hls | undefined
    const at = startRef.current
    const seekStart = () => { if (at && at > 0 && isFinite(v.duration)) v.currentTime = Math.max(0, Math.min(at, v.duration - 5)) }
    v.addEventListener('loadedmetadata', seekStart, { once: true })
    // se nada tocar em 25 s, avisa em vez de ficar girando para sempre
    const watchdog = window.setTimeout(() => { if (v.readyState < 3) fail('Este canal demorou demais para responder.') }, many ? 12000 : 25000)
    // o pedido sai um instante depois: se o canal for trocado (ou o React remontar o player) antes disso, nada é aberto.
    // Muitas contas IPTV aceitam uma conexão só, e um pedido abandonado atrasa ou derruba o seguinte.
    let load = () => {}
    let retry = 0
    if (channel.direct && !channel.hls) {
      v.onerror = () => fail('Não foi possível abrir este vídeo. O arquivo pode ter saído do ar ou usar um formato que o navegador não toca.')
      load = () => { v.src = channel.playUrl; v.play().catch(() => {}) }
    } else if (Hls.isSupported()) {
      h = new Hls({
        maxBufferLength: 20, enableWorker: true, lowLatencyMode: false,
        // há outra lista para tentar: desiste mais cedo desta
        ...(many && {
          manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 12000, timeoutRetry: null, errorRetry: null } },
          playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 6000, maxLoadTimeMs: 10000, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 1000 } } },
          fragLoadPolicy: { default: { maxTimeToFirstByteMs: 6000, maxLoadTimeMs: 20000, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 1000 } } },
        }),
      })
      hls.current = h
      h.attachMedia(v)
      load = () => h?.loadSource(channel.playUrl)
      h.on(Hls.Events.LEVEL_LOADED, (_e, data) => setVod(!data.details.live))
      h.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        const seen = new Set<number>()
        const ls: Level[] = []
        data.levels.forEach((l, index) => {
          if (l.height && !seen.has(l.height)) { seen.add(l.height); ls.push({ index, label: shortResolution(l.width, l.height) }) }
        })
        setLevels(ls.sort((a, b) => data.levels[b.index].height - data.levels[a.index].height))
        v.play().catch(() => setLoading(false))
      })
      let netRetries = 0, mediaRetries = 0
      h.on(Hls.Events.FRAG_BUFFERED, () => { netRetries = 0; mediaRetries = 0 }) // o vídeo voltou a chegar
      h.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return
        // sem a playlist principal não há o que retomar (startLoad não a baixa de novo): avisa já, com o motivo
        if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR || data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT
          || data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR) {
          window.clearTimeout(watchdog)
          fail(manifestError(data.details, data.response?.code))
          return
        }
        // já tocava: insiste na mesma lista; quem decide que ela caiu é o relógio de "sem imagem", abaixo
        if (bestRef.current && v.currentTime > 0) {
          window.clearTimeout(retry)
          retry = window.setTimeout(() => { if (data.type === Hls.ErrorTypes.MEDIA_ERROR) h?.recoverMediaError(); else h?.startLoad() }, 1000)
          return
        }
        // tenta se recuperar antes de avisar (trocas de anúncio e quedas de rede são comuns em TV ao vivo)
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < (many ? 1 : 3)) { netRetries++; h?.startLoad(); return }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) { mediaRetries++; h?.recoverMediaError(); return }
        fail('Este canal está indisponível no momento. Listas públicas mudam e falham com frequência.')
      })
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.onerror = () => fail('Este canal está indisponível no momento.')
      load = () => { v.src = channel.playUrl; v.play().catch(() => {}) }
    } else {
      setErr('Este navegador não suporta reprodução de TV ao vivo (HLS).')
    }
    // ao vivo: percebe o canal que parou no meio sem avisar
    let last = -1, since = Date.now(), nudged = false
    const stuck = !bestRef.current ? 0 : window.setInterval(() => {
      if (v.paused || v.currentTime !== last || !navigator.onLine) { last = v.currentTime; since = Date.now(); nudged = false; return }
      if (last > 0 && !nudged && Date.now() - since > 8000) { nudged = true; h?.startLoad() }
      if (last > 0 && Date.now() - since > DOWN) { since = Date.now(); fail('O canal parou de transmitir.') }
    }, 500)
    const opening = window.setTimeout(() => { lastOpen = Date.now(); load() }, Date.now() - lastOpen < 600 ? 250 : 0)
    return () => {
      window.clearTimeout(opening)
      window.clearTimeout(retry)
      window.clearTimeout(watchdog)
      window.clearInterval(stuck)
      v.removeEventListener('loadedmetadata', seekStart)
      h?.destroy(); hls.current = undefined
      v.onerror = null; v.removeAttribute('src'); v.load()
    }
  }, [channel.playUrl, channel.direct, channel.hls, tries, fail]) // eslint-disable-line react-hooks/exhaustive-deps

  // qualidade e áudio do que está tocando
  useEffect(() => {
    const v = video.current
    if (!v) return
    setRes(''); setAudios([]); setAudio(0); setCanPickAudio(false)
    const size = () => setRes(v.videoWidth > 0 ? shortResolution(v.videoWidth, v.videoHeight) : '')
    v.addEventListener('loadedmetadata', size)
    v.addEventListener('resize', size) // o HLS troca de qualidade no meio do vídeo
    const ctl = new AbortController()
    const h = hls.current
    let playing: AudioInfo = {} // formato do áudio que chegou; as playlists quase nunca informam
    const fromHls = () => {
      if (!h) return
      const tracks = h.audioTracks
      const now = Math.max(0, h.audioTrack)
      setAudio(now)
      setCanPickAudio(tracks.length > 1)
      setAudios(tracks.length
        ? tracks.map((t, i) => ({ lang: t.lang, name: t.name, channels: parseInt(t.channels ?? '') || (i === now ? playing.channels : undefined), codec: t.audioCodec ?? (i === now ? playing.codec : undefined) }))
        : playing.codec ? [playing] : [])
    }
    const fromFile = async () => {
      const list = await readAudioTracks(channel.playUrl, ctl.signal)
      if (ctl.signal.aborted) return
      const native = nativeAudio(v)
      if (native && native.length > 1) {
        const all = Array.from({ length: native.length }, (_, i) => native[i])
        setAudios(all.map((t, i) => (list.length === all.length ? list[i] : { lang: t.language, name: t.label })))
        setAudio(Math.max(0, all.findIndex((t) => t.enabled)))
        setCanPickAudio(true)
      } else setAudios(list)
    }
    if (h) {
      h.on(Hls.Events.AUDIO_TRACKS_UPDATED, fromHls)
      h.on(Hls.Events.AUDIO_TRACK_SWITCHED, fromHls)
      h.on(Hls.Events.BUFFER_CODECS, (_e, data) => {
        const a = data.audio ?? data.audiovideo
        if (!a) return
        playing = { codec: a.levelCodec || a.codec, channels: data.audio?.metadata?.channelCount }
        fromHls()
      })
    } else if (channel.direct && !channel.hls) {
      // só depois que o vídeo abriu: alguns servidores limitam as conexões por lista
      v.addEventListener('loadeddata', fromFile, { once: true })
    }
    return () => {
      ctl.abort()
      v.removeEventListener('loadedmetadata', size)
      v.removeEventListener('resize', size)
      v.removeEventListener('loadeddata', fromFile)
    }
  }, [channel.playUrl, channel.direct, channel.hls, tries])

  const refreshSubs = useCallback(() => {
    const v = video.current
    if (!v) return
    const h = hls.current
    const ours = new Set(files.current.map((t) => t.track))
    const list: Sub[] = []
    if (h) h.subtitleTracks.forEach((t, i) => list.push({ key: `hls:${i}`, label: t.name || t.lang || `Legenda ${i + 1}` }))
    else Array.from(v.textTracks).forEach((t, i) => {
      if (!ours.has(t) && (t.kind === 'subtitles' || t.kind === 'captions')) list.push({ key: `native:${i}`, label: t.label || t.language || `Legenda ${i + 1}` })
    })
    files.current.forEach((t, i) => list.push({ key: `file:${i}`, label: t.label }))
    setSubs(list)
  }, [])

  const pickSub = useCallback((key: string) => {
    const v = video.current
    if (!v) return
    const h = hls.current
    Array.from(v.textTracks).forEach((t) => { t.mode = 'disabled' })
    if (h) { h.subtitleTrack = -1; h.subtitleDisplay = false }
    const [kind, n] = key.split(':')
    const i = Number(n)
    if (kind === 'hls' && h) { h.subtitleTrack = i; h.subtitleDisplay = true }
    else if (kind === 'native' && v.textTracks[i]) v.textTracks[i].mode = 'showing'
    else if (kind === 'file' && files.current[i]) files.current[i].track.mode = 'showing'
    setSub(key)
    setCcMenu(false)
  }, [])

  const loadSubFile = async (file: File) => {
    const v = video.current
    if (!v) return
    const el = document.createElement('track')
    el.kind = 'subtitles'
    el.label = file.name.replace(/\.(srt|vtt)$/i, '')
    el.srclang = 'pt'
    el.src = URL.createObjectURL(new Blob([toVtt(await readSubtitle(file))], { type: 'text/vtt' }))
    v.appendChild(el)
    files.current.push(el)
    refreshSubs()
    pickSub(`file:${files.current.length - 1}`)
  }

  // ao trocar de vídeo, as legendas do anterior saem; as novas aparecem conforme o vídeo/HLS as anuncia
  useEffect(() => {
    const v = video.current
    if (!v) return
    setSub('off'); setCcMenu(false)
    const tt = v.textTracks
    tt.addEventListener('addtrack', refreshSubs)
    tt.addEventListener('removetrack', refreshSubs)
    const h = hls.current
    h?.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, refreshSubs)
    refreshSubs()
    return () => {
      tt.removeEventListener('addtrack', refreshSubs)
      tt.removeEventListener('removetrack', refreshSubs)
      h?.off(Hls.Events.SUBTITLE_TRACKS_UPDATED, refreshSubs)
      files.current.forEach((t) => { URL.revokeObjectURL(t.src); t.remove() })
      files.current = []
    }
  }, [channel.playUrl, tries, refreshSubs])

  // posição de filmes e séries (vídeo com duração definida); o canal vai junto porque, ao trocar, o aviso é do anterior
  useEffect(() => {
    const v = video.current
    if (!v) return
    const ch = channel
    let t = 0, d = 0
    const track = () => { if (isFinite(v.duration) && v.duration > 0) { t = v.currentTime; d = v.duration } }
    const report = () => { if (d > 0 && t > 0) progressRef.current?.(ch, t, d) }
    const ended = () => { track(); t = d; report() }
    const timer = window.setInterval(() => { if (!v.paused) report() }, 15000)
    v.addEventListener('timeupdate', track)
    v.addEventListener('pause', report)
    v.addEventListener('ended', ended)
    return () => {
      window.clearInterval(timer)
      v.removeEventListener('timeupdate', track)
      v.removeEventListener('pause', report)
      v.removeEventListener('ended', ended)
      report()
    }
  }, [channel])

  useEffect(() => { if (video.current) { video.current.volume = volume; video.current.muted = muted } }, [volume, muted, channel.playUrl])
  useEffect(() => { poke(); return () => window.clearTimeout(hideTimer.current) }, [channel.playUrl, poke])
  useEffect(() => { setMenu(false) }, [channel.playUrl])
  useEffect(() => { if (!expanded) setDrawer(false) }, [expanded])
  useEffect(() => {
    if (!drawer) return
    const el = box.current?.querySelector<HTMLElement>('[data-drawer] [aria-current=true]')
    el?.focus(); el?.scrollIntoView({ block: 'center' })
  }, [drawer])
  useEffect(() => { if (hls.current) hls.current.subtitleDisplay = false }, [channel.playUrl, tries]) // começa sem legenda

  // tela cheia real quando existe; senão (iPhone) o player ocupa a tela por CSS
  useEffect(() => {
    const h = () => {
      const on = document.fullscreenElement === box.current
      setFs(on)
      try {
        const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
        if (on && coarse()) o.lock?.('landscape').catch(() => {}); else if (!on) o.unlock?.()
      } catch { /* orientação não suportada */ }
    }
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  useEffect(() => {
    if (!fake) return
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [fake])

  const toggleFs = useCallback(() => {
    const el = box.current
    if (!el) return
    if (document.fullscreenElement) { document.exitFullscreen(); return }
    if (fake) { setFake(false); return }
    if (el.requestFullscreen) el.requestFullscreen().catch(() => setFake(true))
    else setFake(true)
  }, [fake])

  const toggle = useCallback(() => {
    const v = video.current
    if (!v) return
    if (v.paused) v.play().catch(() => {}); else v.pause()
  }, [])

  const seekTo = useCallback((t: number) => {
    const v = video.current
    if (!v || !vod) return
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 1))
  }, [vod])

  const goLive = () => {
    const v = video.current
    if (!v) return
    const edge = hls.current?.liveSyncPosition ?? (v.seekable.length ? v.seekable.end(v.seekable.length - 1) : undefined)
    if (edge != null && isFinite(edge)) v.currentTime = edge
    v.play().catch(() => {})
  }

  const pip = () => {
    const v = video.current
    if (!v) return
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {})
    else v.requestPictureInPicture?.().catch(() => {})
  }

  const pickLevel = (i: number) => {
    setLevel(i)
    if (hls.current) hls.current.currentLevel = i
    setMenu(false)
  }

  const pickAudio = (i: number) => {
    const native = nativeAudio(video.current)
    if (hls.current) hls.current.audioTrack = i
    else if (native) for (let n = 0; n < native.length; n++) native[n].enabled = n === i
    setAudio(i)
    setMenu(false)
  }

  // atalhos: espaço = pausar, f = tela cheia, m = mudo, ←/→ = canal anterior/próximo (ou 10 s em filmes e séries)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = (e.target as HTMLElement)?.tagName
      // tela cheia ao vivo: cima/baixo trocam de canal e a esquerda abre a lista (com ela aberta, as setas andam nela)
      if (live && expanded && e.key.startsWith('Arrow')) {
        e.preventDefault()
        poke()
        if (drawer) {
          const items = Array.from(box.current?.querySelectorAll<HTMLElement>('[data-drawer] button') ?? [])
          const at = items.indexOf(document.activeElement as HTMLElement)
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { const n = items[Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]; n?.focus(); n?.scrollIntoView({ block: 'nearest' }) }
          else if (e.key === 'ArrowRight') setDrawer(false)
        } else if (e.key === 'ArrowUp') onNext?.()
        else if (e.key === 'ArrowDown') onPrev?.()
        else if (e.key === 'ArrowLeft') setDrawer(true)
        return
      }
      if (t === 'BUTTON' && (e.key === ' ' || !box.current?.contains(e.target as Node))) return // o botão em foco responde
      if (t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA') return
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle() }
      else if (e.key === 'f') toggleFs()
      else if (e.key === 'm') setMuted((m) => !m)
      else if (e.key === 'ArrowRight') { if (vod) seekTo((video.current?.currentTime ?? 0) + 10); else onNext?.() }
      else if (e.key === 'ArrowLeft') { if (vod) seekTo((video.current?.currentTime ?? 0) - 10); else onPrev?.() }
      else if (e.key === 'Escape' && fake) setFake(false)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [toggle, toggleFs, onNext, onPrev, fake, vod, seekTo, live, expanded, drawer, poke])

  // toque: mostra/esconde os controles; mouse: clique pausa, duplo clique abre tela cheia
  const tapTimer = useRef<number>()
  const onTap = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (menu || ccMenu || drawer) { setMenu(false); setCcMenu(false); setDrawer(false); return }
    if (!touch) { toggle(); return }
    if (tapTimer.current) {
      window.clearTimeout(tapTimer.current); tapTimer.current = undefined
      const r = e.currentTarget.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width
      if (vod && x < 0.35) seekTo((video.current?.currentTime ?? 0) - 10)
      else if (vod && x > 0.65) seekTo((video.current?.currentTime ?? 0) + 10)
      else toggleFs()
      return
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = undefined
      if (showUi && playing) { window.clearTimeout(hideTimer.current); setShowUi(false) } else poke()
    }, 260)
  }

  const nowAudio: AudioInfo | undefined = canPickAudio || audios.length === 1 ? audios[audio] : undefined
  const audioShort = nowAudio ? [langLabel(nowAudio.lang), channelsLabel(nowAudio.channels)].filter(Boolean).join(' · ') || audioLabel(nowAudio)
    : audios.length > 1 ? `${audios.length} áudios` : ''
  const audioText = (a: AudioInfo, i: number) => (audioLabel(a) || `Áudio ${i + 1}`) + (canPlayAudio(a.codec) ? '' : ' (sem som neste navegador)')
  const chip = 'shrink-0 rounded-md bg-nav/75 px-2 py-1 text-xs font-semibold leading-none'
  const menuTitle = 'px-3 py-1.5 font-display text-base font-bold'

  const problem = err ?? best?.error
  const uiVisible = showUi || !playing || !!problem
  const btn = 'grid h-10 w-10 shrink-0 place-items-center rounded-full transition hover:bg-surface2'
  const size = fake ? 'fixed inset-0 z-[100] h-[100dvh] w-screen'
    : fs ? 'h-full w-full'
    : 'relative mx-auto aspect-video w-full rounded-none sm:rounded-3xl'

  const nowP = live && nowOf(live.current, live.now)

  return (
    <div ref={box} data-own-keys onPointerMove={(e) => { if (e.pointerType === 'mouse') poke() }}
      onMouseLeave={() => !touch && playing && !menu && !ccMenu && setShowUi(false)}
      className={`on-video ${size} overflow-hidden bg-nav ${uiVisible ? 'cc-raise' : 'cursor-none'}`}>
      <video ref={video} autoPlay playsInline className="h-full w-full bg-nav" onClick={onTap}
        onTimeUpdate={(e) => setCur(e.currentTarget.currentTime)}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration
          setDur(isFinite(d) ? d : 0)
          if (!hls.current && isFinite(d) && d > 0) setVod(true) // HLS nativo (Safari): duração finita = vídeo gravado
        }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onWaiting={() => setLoading(true)} onPlaying={() => { setLoading(false); setErr(undefined); setPlaying(true); best?.started() }} onCanPlay={() => setLoading(false)} />

      {(loading || best?.searching) && !problem && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <Loader2 size={44} className="animate-spin text-accent-text" />
          {best?.searching && many && <p role="status" className="text-sm font-semibold">{best.note}</p>}
        </div>
      )}

      {!playing && !loading && !best?.searching && !problem && (
        <button onClick={toggle} aria-label="Reproduzir" className="absolute left-1/2 top-1/2 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-accent text-onaccent transition active:scale-95">
          <Play size={30} fill="currentColor" className="ml-1" />
        </button>
      )}

      {problem && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-nav/90 p-6 text-center">
          <Tv size={34} className="text-muted" />
          <p className="max-w-sm text-sm">{problem}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button onClick={() => (many ? best!.auto() : setTries((n) => n + 1))} className="flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-onaccent"><RefreshCw size={15} />Tentar de novo</button>
            {onNext && <button onClick={onNext} className="flex items-center gap-1.5 rounded-xl bg-surface2 px-4 py-2.5 text-sm font-semibold"><SkipForward size={15} />Próximo canal</button>}
          </div>
        </div>
      )}

      <div className={`pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-nav/90 to-transparent px-3 pb-8 pt-3 transition-opacity sm:px-4 ${uiVisible ? 'opacity-100' : 'opacity-0'}`}
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
        {!vod && <LiveBadge className="shrink-0" />}
        <span className="truncate text-sm font-semibold sm:text-base">{live && !expanded ? '' : channel.name}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {best?.option && best.lists > 1 && <span className={`${chip} max-w-[9rem] truncate sm:max-w-[16rem]`} title="Lista em uso">Lista: {best.option.list}</span>}
          {res && <span className={chip} title="Qualidade do vídeo">{res}</span>}
          {audioShort && <span className={`${chip} hidden sm:inline`} title="Áudio">{audioShort}</span>}
          {live && expanded && <NumberTile c={live.current} on className="h-14 w-14 text-lg" />}
        </span>
      </div>

      <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-nav via-nav/70 to-transparent px-3 pt-16 transition-opacity sm:px-5 ${uiVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
        {menu && (
          <div className="absolute bottom-full right-2 mb-1 max-h-[min(22rem,55vh)] min-w-48 max-w-72 overflow-y-auto rounded-2xl bg-surface p-2 text-sm" onClick={(e) => e.stopPropagation()}>
            {best && many && (
              <>
                <div className={menuTitle}>{best.lists > 1 ? 'Lista' : 'Versão'}</div>
                <button onClick={() => { best.auto(); setMenu(false) }} className={`block w-full rounded-lg px-3 py-2 text-left transition hover:bg-surface2 ${best.manual ? '' : 'font-semibold text-accent-text'}`}>Automático</button>
                {best.options.map((o) => (
                  <button key={o.id} onClick={() => { best.pick(o.id); setMenu(false) }}
                    className={`block w-full rounded-lg px-3 py-2 text-left transition hover:bg-surface2 ${best.manual && best.option?.id === o.id ? 'font-semibold text-accent-text' : ''}`}>
                    {optionLabel(o, best.lists)}{!best.manual && best.option?.id === o.id ? ' (em uso)' : ''}
                  </button>
                ))}
              </>
            )}
            <div className={menuTitle}>Qualidade</div>
            {levels.length > 1 ? [{ index: -1, label: 'Automática' }, ...levels].map((l) => (
              <button key={l.index} onClick={() => pickLevel(l.index)}
                className={`block w-full rounded-lg px-3 py-2 text-left transition hover:bg-surface2 ${level === l.index ? 'font-semibold text-accent-text' : ''}`}>
                {l.label}{l.index === -1 && level === -1 && res ? ` (${res})` : ''}
              </button>
            )) : <div className="px-3 py-2">{res || 'Lendo…'}</div>}
            <div className={`${menuTitle} mt-1 pt-2`}>Áudio</div>
            {!audios.length && <div className="px-3 py-2 text-muted">Não informado</div>}
            {audios.map((a, i) => (canPickAudio ? (
              <button key={i} onClick={() => pickAudio(i)}
                className={`block w-full rounded-lg px-3 py-2 text-left transition hover:bg-surface2 ${audio === i ? 'font-semibold text-accent-text' : ''}`}>{audioText(a, i)}</button>
            ) : <div key={i} className="px-3 py-2">{audioText(a, i)}</div>))}
            {!canPickAudio && audios.length > 1 && <p className="px-3 pb-2 pt-1 text-xs text-muted">Este navegador não deixa trocar o áudio deste arquivo.</p>}
          </div>
        )}
        {ccMenu && (
          <div className="absolute bottom-full right-2 mb-1 max-h-[min(18rem,55vh)] min-w-48 overflow-y-auto rounded-2xl bg-surface p-2 text-sm" onClick={(e) => e.stopPropagation()}>
            <div className={menuTitle}>Legendas</div>
            {[{ key: 'off', label: 'Desativadas' }, ...subs].map((t) => (
              <button key={t.key} onClick={() => pickSub(t.key)}
                className={`block w-full truncate rounded-lg px-3 py-2 text-left transition hover:bg-surface2 ${sub === t.key ? 'font-semibold text-accent-text' : ''}`}>{t.label}</button>
            ))}
            <button onClick={() => fileInput.current?.click()} className="mt-1 block w-full rounded-lg px-3 py-2 text-left text-muted transition hover:bg-surface2">
              Carregar arquivo (.srt / .vtt)…
            </button>
          </div>
        )}
        <input ref={fileInput} type="file" accept=".srt,.vtt,text/vtt" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) loadSubFile(f); e.target.value = '' }} />
        {vod && dur > 0 && (
          <input type="range" min={0} max={Math.floor(dur)} value={Math.floor(cur)} onChange={(e) => seekTo(Number(e.target.value))}
            className="seek mb-1 h-5 w-full cursor-pointer accent-accent" aria-label="Posição" />
        )}
        {live && nowP && (
          <div className="mb-2 px-1">
            {expanded && <><div className="font-display text-2xl font-bold tracking-tight md:text-4xl">{nowP.title}</div><div className="mb-3 mt-1 text-sm text-muted">{live.current.name}, {hm(nowP.start)} a {hm(nowP.stop)}</div></>}
            <Progress value={pct(nowP, live.now)} />
          </div>
        )}
        <div className="flex items-center gap-1 sm:gap-1.5">
          {onPrev && <button className={btn} onClick={onPrev} title="Canal anterior (←)" aria-label="Canal anterior"><SkipBack size={20} /></button>}
          <button className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent text-onaccent transition hover:brightness-110 active:scale-95" onClick={toggle} title="Pausar/Reproduzir (espaço)" aria-label="Pausar ou reproduzir">{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" className="ml-0.5" />}</button>
          {onNext && <button className={btn} onClick={onNext} title="Próximo canal (→)" aria-label="Próximo canal"><SkipForward size={20} /></button>}
          {!touch && (
            <span className="ml-1 flex items-center gap-1">
              <button className={btn} onClick={() => setMuted(!muted)} title="Mudo (m)" aria-label="Mudo">{muted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>
              <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false) }} className="w-20 accent-accent" aria-label="Volume" />
            </span>
          )}
          {touch && <button className={btn} onClick={() => setMuted(!muted)} aria-label="Mudo">{muted ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>}
          {vod && dur > 0 && (
            <>
              <button className={btn} onClick={() => seekTo(cur - 10)} title="Voltar 10s (←)" aria-label="Voltar 10 segundos"><RotateCcw size={19} /></button>
              <button className={btn} onClick={() => seekTo(cur + 10)} title="Avançar 10s (→)" aria-label="Avançar 10 segundos"><RotateCw size={19} /></button>
              {goto === null ? (
                <button onClick={() => setGoto('')} title="Ir para um tempo específico" className="whitespace-nowrap rounded-md px-1.5 text-xs tabular-nums hover:bg-surface2 sm:text-sm">{fmt(cur)} / {fmt(dur)}</button>
              ) : (
                <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); const t = parseTime(goto); if (t != null) seekTo(t); setGoto(null) }}>
                  <input autoFocus value={goto} onChange={(e) => setGoto(e.target.value)} onBlur={() => setGoto(null)} placeholder="1:23:45" inputMode="numeric"
                    className="w-20 rounded-md bg-surface2 px-2 py-1 text-xs tabular-nums outline-none sm:text-sm" aria-label="Ir para o tempo" />
                </form>
              )}
            </>
          )}
          <span className="ml-auto flex items-center gap-0.5 sm:gap-1">
            {live && expanded && <button className={btn} onClick={() => setDrawer(true)} title="Lista de canais (←)" aria-label="Lista de canais"><List size={20} /></button>}
            {!vod && <button onClick={goLive} className="mr-1 rounded-xl bg-surface2 px-3 py-2 text-xs font-semibold" title="Voltar para o ao vivo">Ao vivo</button>}
            <button className={btn} onClick={onFavorite} title="Favorito" aria-label="Favorito"><Heart size={20} className={favorite ? 'fill-accent text-accent-text' : ''} /></button>
            {(vod || subs.length > 0) && (
              <button className={btn} onClick={() => { setCcMenu((m) => !m); setMenu(false) }} title="Legendas" aria-label="Legendas">
                <Captions size={20} className={sub !== 'off' ? 'text-accent-text' : ''} />
              </button>
            )}
            {(many || res || levels.length > 1 || audios.length > 0) && <button className={btn} onClick={() => { setMenu((m) => !m); setCcMenu(false) }} title={many ? 'Lista, qualidade e áudio' : 'Qualidade e áudio'} aria-label={many ? 'Lista, qualidade e áudio' : 'Qualidade e áudio'}><Settings size={20} /></button>}
            {typeof document !== 'undefined' && document.pictureInPictureEnabled && !touch && <button className={btn} onClick={pip} title="Picture-in-Picture" aria-label="Picture-in-Picture"><PictureInPicture2 size={20} /></button>}
            <button className={btn} onClick={toggleFs} title="Tela cheia (f)" aria-label="Tela cheia">{expanded ? <Minimize size={20} /> : <Maximize size={20} />}</button>
          </span>
        </div>
      </div>
      {live && expanded && drawer && (
        <div data-drawer className="absolute inset-y-0 left-0 z-10 w-full max-w-sm overflow-y-auto bg-canvas p-5 sm:p-8">
          <h2 className="mb-4 font-display text-2xl font-bold tracking-tight">Canais</h2>
          {live.list.map((c) => {
            const on = c.number === live.current.number, p = nowOf(c, live.now)
            return (
              <button key={c.id} aria-current={on} onClick={() => { live.onPick(c); setDrawer(false) }}
                className={`lazy-row focus-inset flex w-full items-center gap-3 rounded-2xl p-2.5 text-left focus-visible:bg-surface2 ${on ? 'bg-surface2' : 'hover:bg-surface'}`}>
                <NumberTile c={c} on={on} />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p?.title ?? c.name}</span><span className="block truncate text-xs text-muted">{p ? c.name : look(c.genre).label}</span></span>
                {p && <Progress value={pct(p, live.now)} className="w-16 shrink-0" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
