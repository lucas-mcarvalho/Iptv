import { useState } from 'react'
import { Plus } from 'lucide-react'
import { api, type ChannelSource, type SourceKind } from '../api'
import { useToast } from './Toast'
import { btn, btnGhost, input, Modal } from './ui'

const KINDS: { kind: SourceKind; label: string }[] = [
  { kind: 'M3U', label: 'Link' },
  { kind: 'TEXT', label: 'Arquivo ou texto' },
  { kind: 'STALKER', label: 'Portal Stalker/MAG' },
  { kind: 'EPG', label: 'Guia de programação' },
]

export default function AddList({ onClose, onDone }: { onClose: () => void; onDone: (s: ChannelSource) => void }) {
  const toast = useToast()
  const [kind, setKind] = useState<SourceKind>('M3U')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [mac, setMac] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<string>()
  const pick = async (f?: File) => {
    if (!f) return
    try {
      setContent(await f.text()); setFile(f.name)
      if (!name.trim()) setName(f.name.replace(/\.[^.]+$/, ''))
    } catch { toast('Não foi possível ler o arquivo', 'err') }
  }
  const ready = name.trim() && (kind === 'TEXT' ? content.trim() : url.trim() && (kind !== 'STALKER' || mac.trim()))
  const save = async () => {
    setBusy(true)
    try {
      const json = kind === 'TEXT' ? { name, kind, content, section: 'IPTV' } : kind === 'STALKER' ? { name, kind, url, mac, section: 'IPTV' } : { name, kind, url, section: 'IPTV' }
      const s = await api<ChannelSource>('/channels/sources', { method: 'POST', json })
      toast(s.kind === 'EPG' ? 'Guia adicionado' : 'Lista adicionada'); onDone(s)
    }
    catch (e) { toast((e as Error).message, 'err') }
    finally { setBusy(false) }
  }
  return (
    <Modal title="Adicionar lista" onClose={onClose}>
      <div className="mb-4 flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button key={k.kind} onClick={() => setKind(k.kind)}
            className={`rounded-xl px-3 py-2 text-sm font-semibold transition ${kind === k.kind ? 'bg-accent text-onaccent' : 'bg-surface2'}`}>
            {k.label}
          </button>
        ))}
      </div>
      <p className="mb-3 text-xs text-muted">
        {kind === 'M3U' && <>
          Cole o link da lista M3U, de um canal (<code className="rounded bg-surface2 px-1">.m3u8</code>) ou de um vídeo (<code className="rounded bg-surface2 px-1">.mp4</code>).
          Em painéis Xtream o link costuma ser
          <code className="mx-1 rounded bg-surface2 px-1">http://servidor:porta/get.php?username=…&amp;password=…&amp;type=m3u_plus&amp;output=m3u8</code>.
        </>}
        {kind === 'TEXT' && <>Escolha um arquivo <code className="rounded bg-surface2 px-1">.m3u</code>/<code className="rounded bg-surface2 px-1">.m3u8</code> do computador ou cole o conteúdo: M3U normal, M3U copiado de página/PDF (tudo numa linha só) ou só os links, um por linha.</>}
        {kind === 'STALKER' && <>Informe o endereço do seu portal e o MAC cadastrado nele. Filmes e canais ao vivo são carregados do portal.</>}
        {kind === 'EPG'
          ? <>Cole o link do guia em formato XMLTV (<code className="rounded bg-surface2 px-1">.xml</code> ou <code className="rounded bg-surface2 px-1">.xml.gz</code>). Ele vale para todas as listas: os canais são reconhecidos pelo código ou pelo nome.</>
          : <>{' '}Filmes, séries e canais são separados automaticamente. Use apenas listas que você tem direito de assistir.</>}
      </p>
      <input className={input + ' mb-3'} placeholder="Nome (ex.: Minha IPTV)" value={name} onChange={(e) => setName(e.target.value)} />
      {kind === 'TEXT' && (
        <label className={btnGhost + ' mb-3 cursor-pointer'}>
          <Plus size={14} />{file ? `Arquivo: ${file}` : 'Escolher arquivo .m3u'}
          <input type="file" accept=".m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain" className="hidden"
            onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
        </label>
      )}
      {kind === 'TEXT'
        ? <textarea className={input + ' mb-4 h-48 resize-y font-mono text-xs'} placeholder={'#EXTM3U\n#EXTINF:-1 group-title="Filmes",Nome\nhttp://…'} value={content} onChange={(e) => { setContent(e.target.value); setFile(undefined) }} />
        : <input className={input + (kind === 'STALKER' ? ' mb-3' : ' mb-4')} placeholder={kind === 'STALKER' ? 'Portal (http://host:porta/c/)' : kind === 'EPG' ? 'https://…/guia.xml.gz' : 'http://servidor/get.php?username=… ou https://…/canal.m3u8'} value={url} onChange={(e) => setUrl(e.target.value)} />}
      {kind === 'STALKER' && <input className={input + ' mb-4 font-mono'} placeholder="MAC (00:1A:79:XX:XX:XX)" value={mac} onChange={(e) => setMac(e.target.value.toUpperCase())} />}
      <button className={btn} disabled={busy || !ready} onClick={save}>{busy ? 'Adicionando…' : 'Adicionar'}</button>
    </Modal>
  )
}
