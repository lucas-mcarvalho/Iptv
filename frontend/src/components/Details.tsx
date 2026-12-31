import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Clock, Heart, Play, Star, X } from 'lucide-react'
import { api, type IptvDetails, type IptvItem, type IptvShow, type IptvVersion } from '../api'
import { useAsync } from '../hooks'
import { useIptv } from '../state/Iptv'
import { Poster, timeLeft } from './Cards'
import { btn, btnGhost, Notice, Spinner } from './ui'

/** "4K (2160p)", "Full HD (1080p)"… a partir do tamanho do vídeo. */
function resolutionLabel(w: number, h: number) {
  if (w >= 3200 || h >= 1700) return '4K (2160p)'
  if (w >= 1800 || h >= 1000) return 'Full HD (1080p)'
  if (w >= 1200 || h >= 700) return 'HD (720p)'
  return `SD (${h}p)`
}

const fmtRuntime = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`)
const versionLabel = (v: IptvVersion) => [v.audio, ...v.quality].filter(Boolean).join(', ') || 'Versão padrão'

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

function Chip({ children, accent }: { children: ReactNode; accent?: boolean }) {
  return <span className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${accent ? 'bg-accent text-onaccent' : 'bg-surface2'}`}>{children}</span>
}

/** Detalhes de um filme ou série: sinopse, direção, elenco (TMDB), versões e qualidade, e os episódios. */
export default function Details({ source, item, onClose }: { source: number; item: IptvItem; onClose: () => void }) {
  const { lib, playMovie: onPlay, playEpisode: onPlayEpisode } = useIptv()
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
    <motion.div className="fixed inset-0 z-[70] overflow-y-auto bg-nav/85 sm:p-6" data-focus-scope role="dialog" aria-modal aria-label={item.name} onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="relative mx-auto min-h-full w-full max-w-4xl overflow-hidden bg-canvas sm:min-h-0 sm:rounded-3xl"
        initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', damping: 26, stiffness: 280 }} onClick={(e) => e.stopPropagation()}>
        <div className="relative h-52 overflow-hidden sm:h-80">
          {backdrop && <img src={backdrop} alt="" className={`h-full w-full object-cover ${info?.backdrop ? 'opacity-70' : 'scale-110 opacity-40 blur-2xl'}`} />}
          <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/50 to-transparent" />
          <button onClick={onClose} autoFocus aria-label="Fechar" className="absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full bg-nav/80 transition hover:bg-nav"><X size={20} /></button>
        </div>

        <div className="relative -mt-24 px-5 pb-8 sm:-mt-36 sm:px-8">
          <div className="flex items-end gap-4 sm:gap-6">
            <div className="aspect-[2/3] w-24 shrink-0 overflow-hidden rounded-2xl bg-surface2 sm:w-40">
              <Poster src={poster} name={item.name} />
            </div>
            <div className="min-w-0 pb-1">
              <h2 className="font-display text-2xl font-bold leading-tight tracking-tight sm:text-5xl">{info?.title ?? data?.title ?? item.name}</h2>
              {info?.originalTitle && info.originalTitle !== info.title && <p className="mt-1 truncate text-xs text-muted sm:text-sm">{info.originalTitle}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg">
                {(info?.year ?? data?.year ?? item.year) && <span>{info?.year ?? data?.year ?? item.year}</span>}
                {runtime ? <span className="flex items-center gap-1"><Clock size={14} />{fmtRuntime(runtime)}{series ? ' por episódio' : ''}</span> : null}
                {info?.rating ? <span className="flex items-center gap-1 font-semibold text-accent-text"><Star size={14} fill="currentColor" />{info.rating.toFixed(1)}</span> : null}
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
              <Heart size={16} className={lib.has(current) ? 'fill-accent text-accent-text' : ''} />{lib.has(current) ? 'Nos favoritos' : 'Favoritar'}
            </button>
          </div>
          {!series && resume && resume.duration > 0 && (
            <div className="mt-3 flex max-w-sm items-center gap-3 text-xs text-muted">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-line"><div className="h-full bg-accent" style={{ width: `${(resume.position / resume.duration) * 100}%` }} /></div>
              {timeLeft(resume)}
            </div>
          )}

          {error && <div className="mt-5"><Notice text={error} /></div>}
          {loading && <Spinner />}

          {data && data.versions.length > 1 && (
            <section className="mt-6">
              <h3 className="mb-2 font-display text-lg font-bold tracking-tight">Versões e qualidade</h3>
              <div className="flex flex-wrap gap-2">
                {data.versions.map((v) => (
                  <button key={v.id} onClick={() => { setVid(v.id); setSeason(null) }}
                    className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${v.id === version?.id ? 'bg-accent text-onaccent' : 'bg-surface hover:bg-surface2'}`}>
                    {versionLabel(v)}{v.episodes ? <span className="opacity-60"> · {v.episodes} eps</span> : null}
                  </button>
                ))}
              </div>
            </section>
          )}

          {version && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="mr-1 text-muted">Qualidade:</span>
              {version.quality.map((q) => <Chip key={q} accent>{q}</Chip>)}
              {file ? <Chip accent>{file.label}</Chip> : (current.direct || series) && <span className="text-muted">{version.quality.length ? '' : 'lendo o arquivo…'}</span>}
              {current.hls && <Chip>Adaptativa (HLS)</Chip>}
              <span className="ml-2 mr-1 text-muted">Áudio:</span><Chip>{version.audio ?? 'Padrão da lista'}</Chip>
              {version.audio?.includes('Legendado') && <Chip>Legenda embutida</Chip>}
            </div>
          )}

          {data && (
            <section className="mt-6">
              <h3 className="mb-2 font-display text-lg font-bold tracking-tight">Sinopse</h3>
              <p className="max-w-3xl text-sm leading-relaxed text-fg">
                {info?.overview ?? (data.metadataError ? data.metadataError
                  : !data.metadata ? 'Para ver sinopse, direção e elenco, adicione uma chave do TMDB nas Configurações (em Perfil).'
                  : 'O TMDB não tem sinopse para este título.')}
              </p>
            </section>
          )}

          {info && info.directors.length > 0 && (
            <section className="mt-5">
              <h3 className="mb-2 font-display text-lg font-bold tracking-tight">{series ? 'Criação e direção' : 'Direção'}</h3>
              <p className="text-sm text-fg">{info.directors.map((d) => d.name).join(', ')}</p>
            </section>
          )}

          {info && info.cast.length > 0 && (
            <section className="mt-6">
              <h3 className="mb-3 font-display text-lg font-bold tracking-tight">Elenco</h3>
              <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
                {info.cast.map((c) => (
                  <div key={c.name + c.role} className="w-24 shrink-0 text-center">
                    <div className="mx-auto mb-2 aspect-square w-20 overflow-hidden rounded-full bg-surface2 ">
                      {c.photo ? <img src={c.photo} alt={c.name} loading="lazy" className="h-full w-full object-cover" />
                        : <div className="grid h-full place-items-center text-lg font-bold text-muted">{c.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</div>}
                    </div>
                    <div className="line-clamp-2 text-xs font-semibold">{c.name}</div>
                    {c.role && <div className="line-clamp-2 text-[11px] text-muted">{c.role}</div>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {series && (
            <section className="mt-6">
              <h3 className="mb-3 font-display text-lg font-bold tracking-tight">Episódios</h3>
              {show.error && <Notice text={show.error} />}
              {show.loading ? <Spinner /> : (
                <>
                  {seasons.length > 1 && (
                    <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto pb-1">
                      {seasons.map((n) => (
                        <button key={n} onClick={() => setSeason(n)}
                          className={`shrink-0 rounded-xl px-4 py-2 text-sm font-semibold transition ${n === cur ? 'bg-accent text-onaccent' : 'bg-surface hover:bg-surface2'}`}>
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
                          className={`group relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-left transition hover:bg-surface2 ${here ? 'bg-surface2' : 'bg-surface'}`}>
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-canvas text-sm font-bold group-hover:bg-accent group-hover:text-onaccent">{e.episode}</span>
                          <span className="min-w-0 flex-1 truncate text-sm">{e.title}</span>
                          {here && <span className="shrink-0 text-xs text-accent-text">{resume.position > 0 ? timeLeft(resume) : 'Próximo'}</span>}
                          <Play size={16} className="shrink-0 text-muted group-hover:text-accent-text" />
                          {here && resume.duration > 0 && <span className="absolute inset-x-0 bottom-0 h-1 bg-accent" style={{ width: `${(resume.position / resume.duration) * 100}%` }} />}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </section>
          )}
          {info && <p className="mt-8 text-[11px] text-muted">Informações: TMDB (themoviedb.org).</p>}
        </div>
      </motion.div>
    </motion.div>
  )
}
