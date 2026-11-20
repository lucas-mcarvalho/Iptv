import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronLeft, ChevronRight, Clock, Film, Heart, Info, ListVideo, MonitorPlay, Play, Plus, Radio, Search, Star, Trash2, Tv, X } from 'lucide-react'
import LivePlayer from '../components/LivePlayer'
import { api, type Channel, type ChannelSource, type IptvDetails, type IptvEpisode, type IptvHome, type IptvItem, type IptvPage, type IptvResume, type IptvShow, type IptvType, type IptvVersion, type SourceKind } from '../api'
import { useToast } from '../components/Toast'
import { btn, btnGhost, input, Modal, Notice, PosterSkeleton, Spinner } from '../components/ui'
import { useAsync } from '../hooks'

export type IptvView = 'home' | 'saved' | IptvType

const SOURCE_KEY = 'streamhub.iptv.source'
/** Favoritos antigos, guardados só no navegador: são levados para o servidor na primeira visita. */
const FAV_KEY = 'streamhub.iptv.favs'
const PAGE = 60

const VIEW_PATH: Record<IptvType, string> = { MOVIE: '/movies', SERIES: '/series', LIVE: '/live' }
const TYPE_LABEL: Record<IptvType, string> = { MOVIE: 'Filmes', SERIES: 'Séries', LIVE: 'Canais ao vivo' }

// ---------- armazenamento (lista escolhida no navegador; salvos e progresso no servidor) ----------

const store = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* sem armazenamento */ } },
}

const itemKey = (it: { type: string; id: string }) => `${it.type}|${it.id}`
const saveBody = (it: IptvItem) => ({ type: it.type, id: it.id, name: it.name, poster: it.poster, group: it.group, year: it.year })

/** Salvos e "continuar assistindo" da lista atual. Ficam no servidor, então valem em qualquer aparelho. */
function useLibrary(source: number | null) {
  const toast = useToast()
  const [saved, setSaved] = useState<IptvItem[]>([])
  const [resume, setResume] = useState<IptvResume[]>([])
  const loadSaved = useCallback(() => { if (source != null) api<IptvItem[]>(`/iptv/${source}/saved`).then(setSaved).catch(() => {}) }, [source])
  const loadResume = useCallback(() => { if (source != null) api<IptvResume[]>(`/iptv/${source}/resume`).then(setResume).catch(() => {}) }, [source])
  useEffect(() => { setSaved([]); setResume([]); loadSaved(); loadResume() }, [loadSaved, loadResume])

  useEffect(() => {
    if (source == null) return
    let old: (IptvItem & { source: number })[]
    try { old = JSON.parse(store.get(FAV_KEY) ?? '[]') } catch { return }
    const mine = old.filter((f) => f.source === source)
    if (!mine.length) return
    Promise.all(mine.map((f) => api(`/iptv/${source}/saved`, { method: 'PUT', json: saveBody(f) })))
      .then(() => { store.set(FAV_KEY, JSON.stringify(old.filter((f) => f.source !== source))); loadSaved() })
      .catch(() => {})
  }, [source, loadSaved])

  const has = (it: IptvItem) => saved.some((x) => itemKey(x) === itemKey(it))
  const toggle = (it: IptvItem) => {
    if (source == null) return
    const on = has(it)
    setSaved((prev) => (on ? prev.filter((x) => itemKey(x) !== itemKey(it)) : [it, ...prev]))
    const req = on ? api(`/iptv/${source}/saved?type=${it.type}&id=${encodeURIComponent(it.id)}`, { method: 'DELETE' })
      : api(`/iptv/${source}/saved`, { method: 'PUT', json: saveBody(it) })
    req.then(() => toast(on ? 'Removido dos salvos' : 'Adicionado aos salvos')).catch((e) => { toast((e as Error).message, 'err'); loadSaved() })
  }
  const resumeOf = (it: { type: string; id: string }) => resume.find((r) => itemKey(r.item) === itemKey(it))
  const forget = (r: IptvResume) => {
    if (source == null) return
    setResume((prev) => prev.filter((x) => x !== r))
    api(`/iptv/${source}/resume?type=${r.item.type}&id=${encodeURIComponent(r.item.id)}`, { method: 'DELETE' })
      .catch((e) => { toast((e as Error).message, 'err'); loadResume() })
  }
  return { saved, resume, has, toggle, resumeOf, forget, loadResume }
}

type Library = ReturnType<typeof useLibrary>

function useIptvSources() {
  const sources = useAsync(() => api<ChannelSource[]>('/channels/sources?section=IPTV'), [])
  const [sourceId, setSourceIdState] = useState<number | null>(() => Number(store.get(SOURCE_KEY)) || null)
  const list = sources.data ?? []
  const valid = list.some((s) => s.id === sourceId) ? sourceId : list[0]?.id ?? null
  const setSourceId = (id: number | null) => { setSourceIdState(id); if (id != null) store.set(SOURCE_KEY, String(id)) }
  return { list, loading: sources.loading, error: sources.error, reload: sources.reload, sourceId: valid, setSourceId }
}

const asChannel = (it: { id: string; name: string; poster?: string; group: string; hls: boolean; direct: boolean; playUrl?: string }): Channel =>
  ({ id: Number(it.id) || 0, name: it.name, logo: it.poster, group: it.group, genres: [], hls: it.hls, direct: it.direct, playUrl: it.playUrl ?? '' })

// ---------- peças visuais ----------

function Poster({ src, name, live }: { src?: string; name: string; live?: boolean }) {
  const [bad, setBad] = useState(false)
  if (src && !bad) {
    return <img src={src} alt={name} loading="lazy" onError={() => setBad(true)}
      className={`h-full w-full transition duration-500 group-hover:scale-105 ${live ? 'object-contain p-4' : 'object-cover'}`} />
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-accent-700/40 to-surface2 p-3 text-center">
      {live ? <Tv size={26} className="text-zinc-400" /> : <Film size={26} className="text-zinc-400" />}
      <span className="line-clamp-3 text-xs font-semibold text-zinc-300">{name}</span>
    </div>
  )
}

function ItemCard({ it, onOpen, fav, onFav, fluid }: { it: IptvItem; onOpen: () => void; fav: boolean; onFav: () => void; fluid?: boolean }) {
  const live = it.type === 'LIVE'
  const size = fluid ? 'w-full' : live ? 'w-56 shrink-0 sm:w-64' : 'w-36 shrink-0 sm:w-44'
  return (
    <motion.div className={`group relative ${size}`} whileHover={{ y: -6 }} initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '40px' }}>
      <button onClick={onOpen} className="block w-full text-left">
        <div className={`relative overflow-hidden rounded-2xl bg-surface2 shadow-lg ring-1 ring-white/5 transition group-hover:shadow-accent-500/25 group-hover:ring-accent-500/60 ${live ? 'aspect-video' : 'aspect-[2/3]'}`}>
          <Poster src={it.poster} name={it.name} live={live} />
          <div className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 transition group-hover:opacity-100">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-accent-500 shadow-lg">
              {it.type === 'SERIES' ? <ListVideo size={20} /> : <Play size={20} fill="white" className="ml-0.5" />}
            </span>
          </div>
          {live && <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />AO VIVO</span>}
          {it.episodes ? <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold backdrop-blur">{it.episodes} eps</span> : null}
        </div>
        <div className="mt-2 truncate text-sm font-semibold transition group-hover:text-accent-400" title={it.name}>{it.name}</div>
        <div className="truncate text-xs text-zinc-400">{[it.year, it.group].filter(Boolean).join(' · ')}</div>
      </button>
      <button onClick={onFav} title={fav ? 'Remover dos salvos' : 'Salvar'}
        className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 backdrop-blur transition md:opacity-0 md:group-hover:opacity-100">
        <Heart size={14} className={fav ? 'fill-accent-500 text-accent-500' : ''} />
      </button>
    </motion.div>
  )
}

/** "Faltam 1 h 20 min" / "Faltam 12 min". */
function timeLeft(r: IptvResume) {
  if (r.duration <= 0) return null
  const m = Math.max(1, Math.round((r.duration - r.position) / 60))
  return `Faltam ${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`}`
}

function ResumeCard({ r, onOpen, onRemove, fluid }: { r: IptvResume; onOpen: () => void; onRemove: () => void; fluid?: boolean }) {
  const pct = r.duration > 0 ? Math.min(100, (r.position / r.duration) * 100) : 0
  const ep = r.item.type === 'SERIES' && r.episode ? `T${r.episode.season} E${r.episode.episode}` : null
  return (
    <motion.div className={`group relative ${fluid ? 'w-full' : 'w-36 shrink-0 sm:w-44'}`} whileHover={{ y: -6 }} initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '40px' }}>
      <button onClick={onOpen} className="block w-full text-left">
        <div className="relative aspect-[2/3] overflow-hidden rounded-2xl bg-surface2 shadow-lg ring-1 ring-white/5 transition group-hover:shadow-accent-500/25 group-hover:ring-accent-500/60">
          <Poster src={r.item.poster} name={r.item.name} />
          <div className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 transition group-hover:opacity-100">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-accent-500 shadow-lg"><Play size={20} fill="white" className="ml-0.5" /></span>
          </div>
          {ep && <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold backdrop-blur">{ep}</span>}
          <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20"><div className="h-full bg-accent-500" style={{ width: `${pct}%` }} /></div>
        </div>
        <div className="mt-2 truncate text-sm font-semibold transition group-hover:text-accent-400" title={r.item.name}>{r.item.name}</div>
        <div className="truncate text-xs text-zinc-400">{ep && pct === 0 ? 'Próximo episódio' : timeLeft(r) ?? r.item.group}</div>
      </button>
      <button onClick={onRemove} title="Remover de continuar assistindo"
        className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 backdrop-blur transition md:opacity-0 md:group-hover:opacity-100">
        <X size={14} />
      </button>
    </motion.div>
  )
}

function Rail({ title, more, children, loading }: { title: string; more?: string; children: React.ReactNode; loading?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const scroll = (d: number) => ref.current?.scrollBy({ left: d * ref.current.clientWidth * 0.85, behavior: 'smooth' })
  return (
    <section className="mb-10">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="truncate text-xl font-bold tracking-tight md:text-2xl">{title}</h2>
        <div className="flex shrink-0 items-center gap-2">
          {more && <Link to={more} className="mr-1 text-sm font-semibold text-accent-400 hover:underline">Ver tudo</Link>}
          <button onClick={() => scroll(-1)} aria-label="Voltar" className="grid h-9 w-9 place-items-center rounded-full border border-line bg-surface transition hover:border-accent-500 hover:text-accent-400"><ChevronLeft size={18} /></button>
          <button onClick={() => scroll(1)} aria-label="Avançar" className="grid h-9 w-9 place-items-center rounded-full border border-line bg-surface transition hover:border-accent-500 hover:text-accent-400"><ChevronRight size={18} /></button>
        </div>
      </div>
      {loading
        ? <div className="no-scrollbar flex gap-4 overflow-hidden">{Array.from({ length: 8 }).map((_, i) => <PosterSkeleton key={i} />)}</div>
        : <div ref={ref} className="no-scrollbar -mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-3 pt-1">{children}</div>}
    </section>
  )
}

function Hero({ items, onPlay, onInfo }: { items: IptvItem[]; onPlay: (it: IptvItem) => void; onInfo: (it: IptvItem) => void }) {
  const list = items.filter((x) => x.poster).slice(0, 8)
  const [i, setI] = useState(0)
  useEffect(() => {
    if (list.length < 2) return
    const t = setInterval(() => setI((v) => (v + 1) % list.length), 8000)
    return () => clearInterval(t)
  }, [list.length])
  const it = list[i % Math.max(1, list.length)]
  if (!it) return null
  return (
    <section className="relative h-[72vh] min-h-[500px] w-full overflow-hidden">
      <AnimatePresence>
        <motion.img key={it.id + 'bg'} src={it.poster} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
          initial={{ opacity: 0 }} animate={{ opacity: 0.5 }} exit={{ opacity: 0 }} transition={{ duration: 1 }} />
      </AnimatePresence>
      <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/40 to-black/30" />
      <div className="absolute inset-0 bg-gradient-to-r from-canvas/90 via-canvas/40 to-transparent" />
      <AnimatePresence mode="wait">
        <motion.div key={it.id} className="absolute inset-x-0 bottom-24 mx-auto flex max-w-[1500px] items-end gap-8 px-5 md:bottom-28 md:px-10"
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.5 }}>
          <img src={it.poster} alt="" className="hidden aspect-[2/3] w-52 rounded-2xl object-cover shadow-2xl ring-1 ring-white/10 md:block" />
          <div className="max-w-2xl">
            <span className="mb-3 inline-block rounded-full bg-accent-500/90 px-3 py-1 text-xs font-bold">{it.type === 'SERIES' ? 'Série' : 'Filme'} · {it.group}</span>
            <h2 className="text-4xl font-extrabold leading-[1.05] tracking-tight drop-shadow-lg md:text-6xl">{it.name}</h2>
            <p className="mt-3 text-sm text-zinc-300">{[it.year, it.episodes ? `${it.episodes} episódios` : null].filter(Boolean).join(' · ')}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button onClick={() => (it.type === 'SERIES' ? onInfo(it) : onPlay(it))}
                className="inline-flex items-center gap-2 rounded-xl bg-accent-500 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-accent-500/30 transition hover:bg-accent-400 active:scale-95">
                {it.type === 'SERIES' ? <><ListVideo size={18} />Ver episódios</> : <><Play size={18} fill="currentColor" />Assistir</>}
              </button>
              <button onClick={() => onInfo(it)}
                className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-5 py-3 text-sm font-bold text-white backdrop-blur transition hover:bg-white/25 active:scale-95">
                <Info size={18} />Detalhes
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
      {list.length > 1 && (
        <div className="absolute bottom-14 left-1/2 flex -translate-x-1/2 gap-1.5 md:bottom-16">
          {list.map((_, n) => <button key={n} onClick={() => setI(n)} aria-label={`Destaque ${n + 1}`}
            className={`h-1.5 rounded-full transition-all duration-500 ${n === i ? 'w-8 bg-accent-500' : 'w-1.5 bg-white/35 hover:bg-white/70'}`} />)}
        </div>
      )}
    </section>
  )
}

// ---------- player e episódios ----------

/** `startAt`: segundo em que o vídeo começa (continuar de onde parou). */
type Playing = { title: string; sub?: string; channel: Channel; list?: Channel[]; index?: number; fav?: IptvItem; startAt?: number }

function PlayerOverlay({ p, onClose, onStep, fav, onFav, onProgress }: {
  p: Playing; onClose: () => void; onStep: (d: number) => void; fav: boolean; onFav: () => void
  onProgress: (channel: Channel, position: number, duration: number) => void
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose() }
    window.addEventListener('keydown', h)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = '' }
  }, [onClose])
  const many = (p.list?.length ?? 0) > 1
  return (
    <motion.div className="fixed inset-0 z-[90] flex flex-col items-center justify-center bg-black/95 p-0 backdrop-blur sm:p-6"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="w-full max-w-6xl">
        <div className="mb-3 flex items-start justify-between gap-4 px-4 sm:px-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-bold sm:text-2xl">{p.title}</div>
            {p.sub && <div className="truncate text-xs text-zinc-400 sm:text-sm">{p.sub}</div>}
          </div>
          <button onClick={onClose} aria-label="Fechar" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"><X size={20} /></button>
        </div>
        <LivePlayer channel={p.channel} favorite={fav} onFavorite={onFav} startAt={p.startAt} onProgress={onProgress}
          onPrev={many ? () => onStep(-1) : undefined} onNext={many ? () => onStep(1) : undefined} />
        <p className="mt-3 px-4 text-center text-xs text-zinc-500 sm:px-0">Se o vídeo não abrir, o arquivo pode usar um formato que o navegador não toca (ex.: áudio AC3/DTS ou vídeo HEVC).</p>
      </div>
    </motion.div>
  )
}

/** "4K (2160p)", "Full HD (1080p)"… a partir do tamanho do vídeo. */
function resolutionLabel(w: number, h: number) {
  if (w >= 3200 || h >= 1700) return '4K (2160p)'
  if (w >= 1800 || h >= 1000) return 'Full HD (1080p)'
  if (w >= 1200 || h >= 700) return 'HD (720p)'
  return `SD (${h}p)`
}

const fmtRuntime = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`)
const versionLabel = (v: IptvVersion) => [v.audio, ...v.quality].filter(Boolean).join(' · ') || 'Versão padrão'

/**
 * Resolução e duração lidas do próprio arquivo: o navegador baixa só o cabeçalho do vídeo. `null` enquanto lê ou quando
 * não dá para ler (HLS, ou formato que o navegador não abre).
 */
function useFileInfo(url?: string, direct?: boolean) {
  const [res, setRes] = useState<{ label: string; minutes: number } | null>(null)
  useEffect(() => {
    setRes(null)
    if (!url || !direct) return
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => {
      if (v.videoWidth > 0) setRes({ label: resolutionLabel(v.videoWidth, v.videoHeight), minutes: isFinite(v.duration) ? Math.round(v.duration / 60) : 0 })
    }
    v.src = url
    return () => { v.onloadedmetadata = null; v.removeAttribute('src'); v.load() }
  }, [url, direct])
  return res
}

function Chip({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${accent ? 'border-accent-500/50 bg-accent-500/15 text-accent-400' : 'border-line bg-surface/70 text-zinc-300'}`}>{children}</span>
}

/** Detalhes de um filme ou série: sinopse, direção, elenco (TMDB), versões e qualidade, e os episódios. */
function DetailsModal({ source, item, lib, onClose, onPlay, onPlayEpisode }: {
  source: number; item: IptvItem; lib: Library; onClose: () => void
  onPlay: (it: IptvItem) => void; onPlayEpisode: (show: IptvShow, ep: IptvEpisode, startAt?: number) => void
}) {
  const series = item.type === 'SERIES'
  const { data, loading, error } = useAsync(() => api<IptvDetails>(`/iptv/${source}/details?type=${item.type}&id=${encodeURIComponent(item.id)}`), [source, item.type, item.id])
  const [vid, setVid] = useState(item.id)
  const version = data?.versions.find((v) => v.id === vid) ?? data?.versions[0]
  const current: IptvItem = version
    ? { ...item, id: version.id, name: version.name, playUrl: version.playUrl, hls: version.hls, direct: version.direct, episodes: version.episodes }
    : item
  const info = data?.info
  const resume = lib.resumeOf(current)

  const show = useAsync(() => (series ? api<IptvShow>(`/iptv/${source}/series?key=${encodeURIComponent(current.id)}`) : Promise.resolve(null)), [source, series, current.id])
  const episodes = show.data?.episodes ?? []
  const seasons = useMemo(() => [...new Set(episodes.map((e) => e.season))].sort((a, b) => a - b), [episodes])
  const [season, setSeason] = useState<number | null>(null)
  const at = resume?.episode ? episodes.find((e) => e.id === resume.episode?.id) : undefined
  const cur = season != null && seasons.includes(season) ? season : at ? at.season : seasons[0]
  const eps = episodes.filter((e) => e.season === cur)
  const file = useFileInfo(series ? eps[0]?.playUrl : current.playUrl, series ? eps[0]?.direct && !eps[0]?.hls : current.direct && !current.hls)

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const poster = item.poster || info?.poster
  const backdrop = info?.backdrop || poster
  const runtime = info?.runtime || (!series && file?.minutes) || undefined
  const play = () => {
    if (!series) { onPlay(current); return }
    if (!show.data) return
    const first = at ?? episodes[0]
    if (first) onPlayEpisode(show.data, first, at ? resume?.position : undefined)
  }
  const label = series
    ? at ? `${resume && resume.position > 0 ? 'Continuar' : 'Assistir'} T${at.season} E${at.episode}` : 'Assistir T1 E1'
    : resume ? 'Continuar' : 'Assistir'

  return (
    <motion.div className="fixed inset-0 z-50 overflow-y-auto bg-black/75 backdrop-blur-sm sm:p-6" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="relative mx-auto min-h-full w-full max-w-4xl overflow-hidden bg-canvas shadow-2xl ring-1 ring-white/10 sm:min-h-0 sm:rounded-3xl"
        initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', damping: 26, stiffness: 280 }} onClick={(e) => e.stopPropagation()}>
        <div className="relative h-52 overflow-hidden sm:h-80">
          {backdrop && <img src={backdrop} alt="" className={`h-full w-full object-cover ${info?.backdrop ? 'opacity-70' : 'scale-110 opacity-40 blur-2xl'}`} />}
          <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/50 to-transparent" />
          <button onClick={onClose} aria-label="Fechar" className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full bg-black/60 backdrop-blur transition hover:bg-black/80"><X size={20} /></button>
        </div>

        <div className="relative -mt-24 px-5 pb-8 sm:-mt-36 sm:px-8">
          <div className="flex items-end gap-4 sm:gap-6">
            <div className="aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-xl bg-surface2 shadow-2xl ring-1 ring-white/10 sm:w-40">
              <Poster src={poster} name={item.name} />
            </div>
            <div className="min-w-0 pb-1">
              <h2 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">{info?.title ?? data?.title ?? item.name}</h2>
              {info?.originalTitle && info.originalTitle !== info.title && <p className="mt-1 truncate text-xs text-zinc-400 sm:text-sm">{info.originalTitle}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-300">
                {(info?.year ?? data?.year ?? item.year) && <span>{info?.year ?? data?.year ?? item.year}</span>}
                {runtime ? <span className="flex items-center gap-1"><Clock size={14} />{fmtRuntime(runtime)}{series ? ' por episódio' : ''}</span> : null}
                {info?.rating ? <span className="flex items-center gap-1 font-semibold text-amber-300"><Star size={14} fill="currentColor" />{info.rating.toFixed(1)}</span> : null}
                {series && (seasons.length > 0 || info?.seasons) ? <span>{seasons.length || info?.seasons} temporada(s)</span> : null}
              </div>
            </div>
          </div>

          {info && info.genres.length > 0 && <div className="mt-4 flex flex-wrap gap-1.5">{info.genres.map((g) => <Chip key={g}>{g}</Chip>)}</div>}

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button className={btn + ' px-6 py-2.5'} disabled={series ? !show.data : !current.playUrl} onClick={play}>
              <Play size={18} fill="currentColor" />{label}
            </button>
            <button className={btnGhost + ' py-2.5'} onClick={() => lib.toggle(current)}>
              <Heart size={16} className={lib.has(current) ? 'fill-accent-500 text-accent-500' : ''} />{lib.has(current) ? 'Salvo' : 'Salvar'}
            </button>
          </div>
          {!series && resume && resume.duration > 0 && (
            <div className="mt-3 flex max-w-sm items-center gap-3 text-xs text-zinc-400">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15"><div className="h-full bg-accent-500" style={{ width: `${(resume.position / resume.duration) * 100}%` }} /></div>
              {timeLeft(resume)}
            </div>
          )}

          {error && <div className="mt-5"><Notice text={error} /></div>}
          {loading && <Spinner />}

          {data && data.versions.length > 1 && (
            <section className="mt-6">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Versões e qualidade</h3>
              <div className="flex flex-wrap gap-2">
                {data.versions.map((v) => (
                  <button key={v.id} onClick={() => { setVid(v.id); setSeason(null) }}
                    className={`rounded-full border px-4 py-1.5 text-xs font-semibold transition ${v.id === version?.id ? 'border-accent-500 bg-accent-600 text-white' : 'border-line text-zinc-300 hover:border-accent-500/60'}`}>
                    {versionLabel(v)}{v.episodes ? <span className="opacity-60"> · {v.episodes} eps</span> : null}
                  </button>
                ))}
              </div>
            </section>
          )}

          {version && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="mr-1 text-zinc-500">Qualidade:</span>
              {version.quality.map((q) => <Chip key={q} accent>{q}</Chip>)}
              {file ? <Chip accent>{file.label}</Chip> : (current.direct || series) && <span className="text-zinc-500">{version.quality.length ? '' : 'lendo o arquivo…'}</span>}
              {current.hls && <Chip>Adaptativa (HLS)</Chip>}
              <span className="ml-2 mr-1 text-zinc-500">Áudio:</span><Chip>{version.audio ?? 'Padrão da lista'}</Chip>
              {version.audio?.includes('Legendado') && <Chip>Legenda embutida</Chip>}
            </div>
          )}

          {data && (
            <section className="mt-6">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Sinopse</h3>
              <p className="max-w-3xl text-sm leading-relaxed text-zinc-200">
                {info?.overview ?? (data.metadataError ? data.metadataError
                  : !data.metadata ? 'Para ver sinopse, direção e elenco, adicione uma chave do TMDB nas Configurações (ícone de engrenagem).'
                  : 'O TMDB não tem sinopse para este título.')}
              </p>
            </section>
          )}

          {info && info.directors.length > 0 && (
            <section className="mt-5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">{series ? 'Criação e direção' : 'Direção'}</h3>
              <p className="text-sm text-zinc-200">{info.directors.map((d) => d.name).join(', ')}</p>
            </section>
          )}

          {info && info.cast.length > 0 && (
            <section className="mt-6">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Elenco</h3>
              <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
                {info.cast.map((c) => (
                  <div key={c.name + c.role} className="w-24 shrink-0 text-center">
                    <div className="mx-auto mb-2 aspect-square w-20 overflow-hidden rounded-full bg-surface2 ring-1 ring-white/10">
                      {c.photo ? <img src={c.photo} alt={c.name} loading="lazy" className="h-full w-full object-cover" />
                        : <div className="grid h-full place-items-center text-lg font-bold text-zinc-500">{c.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</div>}
                    </div>
                    <div className="line-clamp-2 text-xs font-semibold">{c.name}</div>
                    {c.role && <div className="line-clamp-2 text-[11px] text-zinc-400">{c.role}</div>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {series && (
            <section className="mt-6">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-zinc-500">Episódios</h3>
              {show.error && <Notice text={show.error} />}
              {show.loading ? <Spinner /> : (
                <>
                  {seasons.length > 1 && (
                    <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto pb-1">
                      {seasons.map((n) => (
                        <button key={n} onClick={() => setSeason(n)}
                          className={`shrink-0 rounded-full border px-4 py-1.5 text-xs font-semibold transition ${n === cur ? 'border-accent-500 bg-accent-600 text-white' : 'border-line text-zinc-300 hover:border-accent-500/60'}`}>
                          Temporada {n}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {eps.map((e) => {
                      const here = at && at.id === e.id && resume
                      return (
                        <button key={e.id} onClick={() => show.data && onPlayEpisode(show.data, e, here ? resume.position : undefined)}
                          className={`group relative flex w-full items-center gap-3 overflow-hidden rounded-xl border bg-surface/60 px-3 py-2.5 text-left transition hover:border-accent-500/60 hover:bg-surface2 ${here ? 'border-accent-500/60' : 'border-line'}`}>
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface2 text-xs font-bold group-hover:bg-accent-500">{e.episode}</span>
                          <span className="min-w-0 flex-1 truncate text-sm">{e.title}</span>
                          {here && <span className="shrink-0 text-xs text-accent-400">{resume.position > 0 ? timeLeft(resume) : 'Próximo'}</span>}
                          <Play size={16} className="shrink-0 text-zinc-500 group-hover:text-accent-400" />
                          {here && resume.duration > 0 && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent-500" style={{ width: `${(resume.position / resume.duration) * 100}%` }} />}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </section>
          )}
          {info && <p className="mt-8 text-[11px] text-zinc-600">Informações: TMDB (themoviedb.org).</p>}
        </div>
      </motion.div>
    </motion.div>
  )
}

// ---------- listas ----------

const KINDS: { kind: SourceKind; label: string }[] = [
  { kind: 'M3U', label: 'Link' },
  { kind: 'TEXT', label: 'Arquivo ou texto' },
  { kind: 'STALKER', label: 'Portal Stalker/MAG' },
]

function AddList({ onClose, onDone }: { onClose: () => void; onDone: (s: ChannelSource) => void }) {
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
      toast('Lista IPTV adicionada'); onDone(s)
    }
    catch (e) { toast((e as Error).message, 'err') }
    finally { setBusy(false) }
  }
  return (
    <Modal title="Adicionar lista IPTV" onClose={onClose}>
      <div className="mb-4 flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button key={k.kind} onClick={() => setKind(k.kind)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${kind === k.kind ? 'border-accent-500 bg-accent-600 text-white' : 'border-line text-zinc-300 hover:border-accent-500/60'}`}>
            {k.label}
          </button>
        ))}
      </div>
      <p className="mb-3 text-xs text-zinc-400">
        {kind === 'M3U' && <>
          Cole o link da lista M3U, de um canal (<code className="rounded bg-surface2 px-1">.m3u8</code>) ou de um vídeo (<code className="rounded bg-surface2 px-1">.mp4</code>).
          Em painéis Xtream o link costuma ser
          <code className="mx-1 rounded bg-surface2 px-1">http://servidor:porta/get.php?username=…&amp;password=…&amp;type=m3u_plus&amp;output=m3u8</code>.
        </>}
        {kind === 'TEXT' && <>Escolha um arquivo <code className="rounded bg-surface2 px-1">.m3u</code>/<code className="rounded bg-surface2 px-1">.m3u8</code> do computador ou cole o conteúdo: M3U normal, M3U copiado de página/PDF (tudo numa linha só) ou só os links, um por linha.</>}
        {kind === 'STALKER' && <>Informe o endereço do seu portal e o MAC cadastrado nele. Filmes e canais ao vivo são carregados do portal.</>}
        {' '}Filmes, séries e canais são separados automaticamente. Use apenas listas que você tem direito de assistir.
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
        : <input className={input + (kind === 'STALKER' ? ' mb-3' : ' mb-4')} placeholder={kind === 'STALKER' ? 'Portal (http://host:porta/c/)' : 'http://servidor/get.php?username=… ou https://…/canal.m3u8'} value={url} onChange={(e) => setUrl(e.target.value)} />}
      {kind === 'STALKER' && <input className={input + ' mb-4 font-mono'} placeholder="MAC (00:1A:79:XX:XX:XX)" value={mac} onChange={(e) => setMac(e.target.value.toUpperCase())} />}
      <button className={btn} disabled={busy || !ready} onClick={save}>{busy ? 'Adicionando…' : 'Adicionar'}</button>
    </Modal>
  )
}

function SourceBar({ src, onAdd }: { src: ReturnType<typeof useIptvSources>; onAdd: () => void }) {
  const toast = useToast()
  const current = src.list.find((s) => s.id === src.sourceId)
  const remove = async () => {
    if (!current || !confirm(`Remover a lista "${current.name}"?`)) return
    try { await api(`/channels/sources/${current.id}`, { method: 'DELETE' }); src.setSourceId(null); src.reload() }
    catch (e) { toast((e as Error).message, 'err') }
  }
  return (
    <div className="mb-8 flex flex-wrap items-center gap-2">
      {src.list.map((s) => (
        <button key={s.id} onClick={() => src.setSourceId(s.id)}
          className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${s.id === src.sourceId ? 'border-accent-500 bg-accent-600 text-white' : 'border-line text-zinc-300 hover:border-accent-500/60'}`}>
          {s.name}
        </button>
      ))}
      {current && <button onClick={remove} title="Remover esta lista" className="p-1 text-zinc-500 hover:text-red-400"><Trash2 size={15} /></button>}
      <button className={btnGhost} onClick={onAdd}><Plus size={14} />Adicionar lista</button>
    </div>
  )
}

function Empty({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-xl rounded-3xl border border-line bg-surface/60 p-10 text-center">
      <MonitorPlay size={44} className="mx-auto mb-4 text-accent-400" />
      <h1 className="text-3xl font-extrabold tracking-tight">IPTV</h1>
      <p className="mt-2 text-sm text-zinc-400">Adicione o link M3U da sua lista, um link .m3u8, cole o conteúdo da lista ou use um portal Stalker/MAG. O StreamHub separa os filmes, as séries (com temporadas e episódios) e os canais ao vivo.</p>
      <button className={btn + ' mt-6'} onClick={onAdd}><Plus size={16} />Adicionar lista IPTV</button>
    </div>
  )
}

// ---------- página ----------

export default function Iptv({ view }: { view: IptvView }) {
  const src = useIptvSources()
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [details, setDetails] = useState<IptvItem | null>(null)
  const [playing, setPlaying] = useState<Playing | null>(null)
  const source = src.sourceId
  const lib = useLibrary(source)
  // o que cada endereço do player está tocando (filme, ou série e episódio), para guardar onde parou
  const watching = useRef(new Map<string, { source: number; item: IptvItem; ep?: IptvEpisode }>())

  /** Filmes e séries abrem os detalhes; canais tocam direto. */
  const open = (it: IptvItem, list?: IptvItem[]) => {
    if (it.type === 'LIVE') play(it, list)
    else setDetails(it)
  }
  const play = (it: IptvItem, list?: IptvItem[]) => {
    if (!it.playUrl) { toast('Este item não está mais na lista.', 'err'); return }
    const playable = (list ?? [it]).filter((x) => x.type !== 'SERIES' && x.playUrl)
    const chans = playable.map(asChannel)
    const index = Math.max(0, playable.findIndex((x) => x.id === it.id))
    if (it.type === 'MOVIE' && source != null) watching.current.set(chans[index].playUrl, { source, item: it })
    setPlaying({ title: it.name, sub: [it.year, it.group].filter(Boolean).join(' · '), channel: chans[index], list: it.type === 'LIVE' ? chans : undefined, index, fav: it,
      startAt: it.type === 'MOVIE' ? lib.resumeOf(it)?.position : undefined })
  }
  const playEpisode = (show: IptvShow, ep: IptvEpisode, startAt?: number) => {
    const chans = show.episodes.map((e) => asChannel({ ...e, name: e.title, group: show.name }))
    const index = show.episodes.findIndex((e) => e.id === ep.id)
    const item: IptvItem = { id: show.id, type: 'SERIES', name: show.name, poster: show.poster, group: show.group, hls: false, direct: false }
    if (source != null) show.episodes.forEach((e, n) => watching.current.set(chans[n].playUrl, { source, item, ep: e }))
    setPlaying({ title: ep.title, sub: `${show.name} · T${ep.season} E${ep.episode}`, channel: chans[index], list: chans, index, startAt })
  }
  const resumeFrom = (r: IptvResume) => {
    if (r.item.type !== 'SERIES') { play(r.item); return }
    if (!r.episode || source == null) { setDetails(r.item); return }
    const ep = r.episode
    api<IptvShow>(`/iptv/${source}/series?key=${encodeURIComponent(r.item.id)}`)
      .then((show) => playEpisode(show, show.episodes.find((e) => e.id === ep.id) ?? ep, r.position))
      .catch((e) => toast((e as Error).message, 'err'))
  }
  const report = (ch: Channel, position: number, duration: number) => {
    const w = watching.current.get(ch.playUrl)
    if (!w) return // canal ao vivo
    const { item, ep } = w
    api(`/iptv/${w.source}/resume`, { method: 'PUT', json: { ...saveBody(item), episodeId: ep?.id, season: ep?.season, episode: ep?.episode, episodeTitle: ep?.title, position, duration } })
      .then(lib.loadResume).catch(() => {})
  }
  const step = (d: number) => setPlaying((p) => {
    if (!p?.list?.length) return p
    const index = ((p.index ?? 0) + d + p.list.length) % p.list.length
    const c = p.list[index]
    const w = watching.current.get(c.playUrl)
    return { ...p, index, channel: c, title: c.name, startAt: undefined, sub: w?.ep ? `${w.item.name} · T${w.ep.season} E${w.ep.episode}` : p.sub, fav: p.fav && p.fav.type === 'LIVE' ? { ...p.fav, id: String(c.id), name: c.name, poster: c.logo, group: c.group, playUrl: c.playUrl, hls: c.hls, direct: c.direct } : undefined }
  })

  const noLists = !src.loading && src.list.length === 0
  return (
    <div>
      {src.error && <div className="px-5 pt-24 md:px-10"><Notice text={src.error} /></div>}
      {noLists ? <div className={view === 'home' ? 'px-5 pt-24 md:px-10' : ''}><Empty onAdd={() => setAdding(true)} /></div>
        : source == null ? <div className={view === 'home' ? 'px-5 pt-24 md:px-10' : ''}><Spinner /></div>
        : view === 'home'
          ? <HomeView source={source} src={src} lib={lib} onAdd={() => setAdding(true)} onOpen={open} onPlay={play} onResume={resumeFrom} />
          : view === 'saved'
            ? <SavedView source={source} src={src} lib={lib} onAdd={() => setAdding(true)} onOpen={open} onPlay={play} onResume={resumeFrom} />
            : <BrowseView key={source + view} type={view} source={source} src={src} lib={lib} onAdd={() => setAdding(true)} onOpen={open} onPlay={play} onResume={resumeFrom} />}

      <AnimatePresence>
        {details && source != null && (
          <DetailsModal key={itemKey(details)} source={source} item={details} lib={lib} onClose={() => setDetails(null)} onPlay={(it) => play(it)} onPlayEpisode={playEpisode} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {playing && <PlayerOverlay p={playing} onClose={() => setPlaying(null)} onStep={step} onProgress={report}
          fav={!!playing.fav && lib.has(playing.fav)} onFav={() => playing.fav && lib.toggle(playing.fav)} />}
      </AnimatePresence>
      {adding && <AddList onClose={() => setAdding(false)} onDone={(s) => { setAdding(false); src.setSourceId(s.id); src.reload() }} />}
    </div>
  )
}

type ViewProps = {
  source: number; src: ReturnType<typeof useIptvSources>; lib: Library; onAdd: () => void
  onOpen: (it: IptvItem, list?: IptvItem[]) => void; onPlay: (it: IptvItem) => void; onResume: (r: IptvResume) => void
}

const GRID: Record<IptvType, string> = {
  MOVIE: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7',
  SERIES: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7',
  LIVE: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5',
}

function HomeView({ source, src, lib, onAdd, onOpen, onPlay, onResume }: ViewProps) {
  const { data, loading, error } = useAsync(() => api<IptvHome>(`/iptv/${source}/home`), [source])
  const hero = (data?.rows ?? []).filter((r) => r.type !== 'LIVE').flatMap((r) => r.items.slice(0, 3))
  return (
    <div>
      {loading ? <div className="h-[72vh] min-h-[500px] w-full animate-pulse bg-surface2" />
        : hero.length ? <Hero items={hero} onPlay={(it) => onPlay(it)} onInfo={(it) => onOpen(it)} />
        : <div className="h-24" />}
      <div className={`relative z-10 mx-auto max-w-[1500px] px-5 md:px-10 ${hero.length ? '-mt-10' : ''}`}>
        <SourceBar src={src} onAdd={onAdd} />
        {error && <div className="mb-6"><Notice text={error} /></div>}
        {data && (
          <div className="mb-8 flex flex-wrap gap-3">
            {([['MOVIE', data.movies, Film], ['SERIES', data.series, ListVideo], ['LIVE', data.live, Radio]] as const).map(([t, n, Icon]) => (
              <Link key={t} to={VIEW_PATH[t]} className="flex items-center gap-3 rounded-2xl border border-line bg-surface/70 px-5 py-3 transition hover:border-accent-500">
                <Icon size={20} className="text-accent-400" />
                <span><span className="block text-lg font-extrabold leading-none">{n.toLocaleString('pt-BR')}</span><span className="text-xs text-zinc-400">{TYPE_LABEL[t]}</span></span>
              </Link>
            ))}
          </div>
        )}
        {lib.resume.length > 0 && (
          <Rail title="Continuar assistindo" more="/saved">
            {lib.resume.map((r) => <ResumeCard key={itemKey(r.item)} r={r} onOpen={() => onResume(r)} onRemove={() => lib.forget(r)} />)}
          </Rail>
        )}
        {lib.saved.length > 0 && (
          <Rail title="Salvos" more="/saved">
            {lib.saved.map((it) => <ItemCard key={itemKey(it)} it={it} onOpen={() => onOpen(it)} fav onFav={() => lib.toggle(it)} />)}
          </Rail>
        )}
        {loading && [0, 1, 2].map((n) => <Rail key={n} title="Carregando…" loading>{null}</Rail>)}
        {data?.rows.map((r) => (
          <Rail key={r.type + r.group} title={r.type === 'LIVE' ? r.group : `${r.type === 'SERIES' ? 'Séries' : 'Filmes'} · ${r.group}`}
            more={r.type === 'LIVE' ? VIEW_PATH.LIVE : `${VIEW_PATH[r.type]}?group=${encodeURIComponent(r.group)}`}>
            {r.items.map((it) => <ItemCard key={it.id} it={it} onOpen={() => onOpen(it, r.items)} fav={lib.has(it)} onFav={() => lib.toggle(it)} />)}
          </Rail>
        ))}
        {data && data.rows.length === 0 && <p className="py-10 text-center text-zinc-500">Esta lista não tem itens reconhecidos.</p>}
      </div>
    </div>
  )
}

function SavedView({ src, lib, onAdd, onOpen, onResume }: ViewProps) {
  const [tab, setTab] = useState<IptvType | ''>('')
  const types = (['MOVIE', 'SERIES', 'LIVE'] as const).filter((t) => !tab || t === tab)
  const count = (t: IptvType) => lib.saved.filter((it) => it.type === t).length
  return (
    <div>
      <h1 className="mb-1 text-3xl font-extrabold tracking-tight md:text-4xl">Salvos</h1>
      <p className="mb-5 text-sm text-zinc-400">O que você começou a assistir e os filmes, séries e canais que você salvou.</p>
      <SourceBar src={src} onAdd={onAdd} />

      {lib.resume.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-4 text-xl font-bold tracking-tight md:text-2xl">Continuar assistindo</h2>
          <div className={`grid gap-4 ${GRID.MOVIE}`}>
            {lib.resume.map((r) => <ResumeCard key={itemKey(r.item)} r={r} fluid onOpen={() => onResume(r)} onRemove={() => lib.forget(r)} />)}
          </div>
        </section>
      )}

      <div className="no-scrollbar mb-6 flex gap-2 overflow-x-auto pb-1">
        {([['', 'Todos', lib.saved.length], ['MOVIE', 'Filmes', count('MOVIE')], ['SERIES', 'Séries', count('SERIES')], ['LIVE', 'Canais', count('LIVE')]] as const).map(([t, label, n]) => (
          <button key={label} onClick={() => setTab(t)}
            className={`shrink-0 rounded-full border px-4 py-1.5 text-xs font-semibold transition ${tab === t ? 'border-accent-500 bg-accent-600 text-white' : 'border-line text-zinc-300 hover:border-accent-500/60'}`}>
            {label} <span className="opacity-60">{n}</span>
          </button>
        ))}
      </div>

      {types.map((t) => {
        const items = lib.saved.filter((it) => it.type === t)
        if (!items.length) return null
        return (
          <section key={t} className="mb-10">
            <h2 className="mb-4 text-xl font-bold tracking-tight md:text-2xl">{TYPE_LABEL[t]}</h2>
            <div className={`grid gap-4 ${GRID[t]}`}>
              {items.map((it) => <ItemCard key={itemKey(it)} it={it} fluid onOpen={() => onOpen(it, items)} fav onFav={() => lib.toggle(it)} />)}
            </div>
          </section>
        )
      })}
      {types.every((t) => count(t) === 0) && (
        <p className="flex items-center justify-center gap-2 py-12 text-center text-zinc-500">
          <Heart size={16} />Nada salvo ainda. Toque no coração de um filme, série ou canal para salvar.
        </p>
      )}
    </div>
  )
}

function BrowseView({ type, source, src, lib, onAdd, onOpen }: ViewProps & { type: IptvType }) {
  const [params, setParams] = useSearchParams()
  const group = params.get('group') ?? ''
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [items, setItems] = useState<IptvItem[]>([])
  const [total, setTotal] = useState(0)
  const [groups, setGroups] = useState<IptvPage['groups']>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { const t = setTimeout(() => setDebounced(q), 350); return () => clearTimeout(t) }, [q])

  const load = (offset: number) => {
    setLoading(true)
    const qs = new URLSearchParams({ type, offset: String(offset), limit: String(PAGE) })
    if (group) qs.set('group', group)
    if (debounced.trim()) qs.set('q', debounced.trim())
    api<IptvPage>(`/iptv/${source}/items?${qs}`)
      .then((p) => { setItems((prev) => (offset ? [...prev, ...p.items] : p.items)); setTotal(p.total); setGroups(p.groups); setError(null) })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }
  useEffect(() => { load(0) }, [source, type, group, debounced]) // eslint-disable-line react-hooks/exhaustive-deps

  const pickGroup = (g: string) => setParams(g ? { group: g } : {}, { replace: true })
  return (
    <div>
      <h1 className="mb-1 text-3xl font-extrabold tracking-tight md:text-4xl">{TYPE_LABEL[type]}</h1>
      <p className="mb-5 text-sm text-zinc-400">{total.toLocaleString('pt-BR')} {type === 'SERIES' ? 'série(s)' : type === 'LIVE' ? 'canal(is)' : 'filme(s)'}{group ? ` em ${group}` : ''}</p>
      <SourceBar src={src} onAdd={onAdd} />

      {groups.length > 0 && (
        <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto pb-1">
          {[{ name: '', count: groups.reduce((a, g) => a + g.count, 0) }, ...groups].map((g) => (
            <button key={g.name || 'todos'} onClick={() => pickGroup(g.name)}
              className={`shrink-0 rounded-full border px-4 py-1.5 text-xs font-semibold transition ${group === g.name ? 'border-accent-500 bg-accent-600 text-white' : 'border-line text-zinc-300 hover:border-accent-500/60'}`}>
              {g.name || 'Todos'} <span className="opacity-60">{g.count}</span>
            </button>
          ))}
        </div>
      )}

      <div className="relative mb-6 max-w-md">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar em ${TYPE_LABEL[type].toLowerCase()}…`}
          className="w-full rounded-full border border-line bg-surface/70 py-2 pl-9 pr-4 text-sm outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20" />
      </div>

      {error && <div className="mb-4"><Notice text={error} /></div>}
      <div className={`grid gap-4 ${GRID[type]}`}>
        {items.map((it) => <ItemCard key={it.id} it={it} fluid onOpen={() => onOpen(it, items)} fav={lib.has(it)} onFav={() => lib.toggle(it)} />)}
        {loading && items.length === 0 && Array.from({ length: 14 }).map((_, i) => <PosterSkeleton key={i} fluid />)}
      </div>
      {!loading && items.length === 0 && !error && (
        <p className="flex items-center justify-center gap-2 py-12 text-zinc-500"><Info size={16} />Nada encontrado.</p>
      )}
      {items.length < total && (
        <div className="mt-8 text-center">
          <button className={btnGhost + ' px-6 py-2'} disabled={loading} onClick={() => load(items.length)}>
            {loading ? 'Carregando…' : `Mostrar mais (${(total - items.length).toLocaleString('pt-BR')})`}
          </button>
        </div>
      )}
    </div>
  )
}
