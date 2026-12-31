import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Bell, Check, ChevronLeft, ChevronRight, Heart, Play, X } from 'lucide-react'
import type { IptvItem, IptvResume, LiveChannel, Programme } from '../api'
import { dayLabel, hm, look, nowOf, pct } from '../lib'
import { reminderKey } from '../state/reminders'
import { useIptv } from '../state/Iptv'

export function LiveBadge({ className = '' }: { className?: string }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-md bg-live px-2 py-1 text-xs font-semibold leading-none text-white ${className}`}><span className="h-1.5 w-1.5 rounded-full bg-white" />Ao vivo</span>
}

/** Número do canal; `on`: o canal atual. */
export function NumberTile({ c, on, className = 'h-11 w-11 text-sm' }: { c: { number: number }; on?: boolean; className?: string }) {
  return <span className={`grid shrink-0 place-items-center rounded-xl font-bold tabular-nums ${on ? 'bg-accent text-onaccent' : 'bg-surface2 text-fg'} ${className}`}>{c.number}</span>
}

export function Progress({ value, className = '' }: { value: number; className?: string }) {
  return <div className={`h-1 overflow-hidden rounded-full bg-line ${className}`}><div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${value}%` }} /></div>
}

/** Imagem do programa; sem ela, a ilustração do gênero (com o logo do canal, se houver). */
export function Art({ c, p, big, logo = true }: { c: Pick<LiveChannel, 'genre' | 'logo' | 'name'>; p?: Programme; big?: boolean; logo?: boolean }) {
  const [bad, setBad] = useState('')
  const [badLogo, setBadLogo] = useState('')
  const photo = p?.image && p.image !== bad ? p.image : undefined
  return (
    <>
      <img src={photo ?? look(c.genre).art} alt="" loading={big ? 'eager' : 'lazy'} onError={() => photo && setBad(photo)} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
      {logo && c.logo && c.logo !== badLogo && (
        <img src={c.logo} alt="" loading="lazy" onError={() => setBadLogo(c.logo!)} referrerPolicy="no-referrer" className="absolute bottom-2 right-2 h-8 max-w-[4.5rem] rounded-md bg-nav/70 object-contain p-1" />
      )}
    </>
  )
}

export function FavButton({ on, onClick, className = '' }: { on: boolean; onClick: () => void; className?: string }) {
  return (
    <button onClick={onClick} aria-pressed={on} aria-label={on ? 'Remover dos favoritos' : 'Favoritar'} title={on ? 'Remover dos favoritos' : 'Favoritar'}
      className={`grid place-items-center rounded-full bg-nav/75 transition hover:bg-nav ${className}`}><Heart size={15} className={on ? 'fill-accent text-accent-text' : ''} /></button>
  )
}

const frame = 'relative block w-full overflow-hidden rounded-2xl bg-surface outline outline-0 outline-offset-0 outline-accent transition-[outline-width] group-hover:outline-[3px] focus-visible:outline-[3px]'
const PlayDot = () => <span className="absolute inset-0 grid place-items-center opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100"><span className="grid h-12 w-12 place-items-center rounded-full bg-accent text-onaccent"><Play size={20} fill="currentColor" className="ml-0.5" /></span></span>

/** Canal com o programa que está no ar. */
export function LiveCard({ c, now, fluid, genre }: { c: LiveChannel; now: number; fluid?: boolean; genre?: string }) {
  const { watch } = useIptv()
  const p = nowOf(c, now)
  return (
    <div className={`group relative ${fluid ? 'w-full' : 'w-60 shrink-0 snap-start md:w-72'}`}>
      <button onClick={() => watch(c.id, genre)} className="block w-full text-left focus-visible:outline-none [&:focus-visible>span:first-child]:outline-[3px]">
        <span className={`${frame} aspect-video`}><Art c={c} p={p} /><LiveBadge className="absolute left-2.5 top-2.5" /><PlayDot /></span>
        {p ? <Progress value={pct(p, now)} className="mt-2.5" /> : <span className="mt-2.5 block h-1" />}
        <span className="mt-2 block truncate text-[15px] font-semibold transition group-hover:text-accent-text">{p?.title ?? c.name}</span>
        <span className="block truncate text-sm text-muted">{p ? `${c.name}, até ${hm(p.stop)}` : `Canal ${c.number}, ${look(c.genre).label.toLowerCase()}`}</span>
      </button>
    </div>
  )
}

function Poster({ src, name }: { src?: string; name: string }) {
  const [bad, setBad] = useState(false)
  if (src && !bad) return <img src={src} alt="" loading="lazy" onError={() => setBad(true)} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
  return <span className="flex h-full items-end bg-surface2 p-3 font-display text-lg font-bold leading-tight"><span className="line-clamp-4">{name}</span></span>
}
export { Poster }

export function PosterCard({ it, fluid }: { it: IptvItem; fluid?: boolean }) {
  const { open, lib } = useIptv()
  const live = it.type === 'LIVE'
  return (
    <div className={`group relative ${fluid ? 'w-full' : live ? 'w-60 shrink-0 snap-start' : 'w-32 shrink-0 snap-start sm:w-44'}`}>
      <button onClick={() => open(it)} className="block w-full text-left focus-visible:outline-none [&:focus-visible>span:first-child]:outline-[3px]">
        <span className={`${frame} ${live ? 'aspect-video' : 'aspect-[2/3]'}`}>
          {live ? <Art c={{ genre: '', logo: it.poster, name: it.name }} /> : <Poster src={it.poster} name={it.name} />}
          {live && <LiveBadge className="absolute left-2.5 top-2.5" />}<PlayDot />
        </span>
        <span className="mt-2.5 block truncate text-[15px] font-semibold transition group-hover:text-accent-text" title={it.name}>{it.name}</span>
        <span className="block truncate text-sm text-muted">{[it.year, it.episodes ? `${it.episodes} episódios` : null].filter(Boolean).join(', ') || it.group}</span>
      </button>
      <FavButton on={lib.has(it)} onClick={() => lib.toggle(it)} className="absolute right-2 top-2 h-9 w-9 md:opacity-0 md:focus-visible:opacity-100 md:group-hover:opacity-100" />
    </div>
  )
}

/** "Faltam 1 h 20 min" / "Faltam 12 min". */
export function timeLeft(r: IptvResume) {
  if (r.duration <= 0) return null
  const m = Math.max(1, Math.round((r.duration - r.position) / 60))
  return `Faltam ${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`}`
}

export function ResumeCard({ r, fluid }: { r: IptvResume; fluid?: boolean }) {
  const { resumeFrom, lib } = useIptv()
  const done = r.duration > 0 ? Math.min(100, (r.position / r.duration) * 100) : 0
  const ep = r.item.type === 'SERIES' && r.episode ? `T${r.episode.season} E${r.episode.episode}` : null
  return (
    <div className={`group relative ${fluid ? 'w-full' : 'w-32 shrink-0 snap-start sm:w-44'}`}>
      <button onClick={() => resumeFrom(r)} className="block w-full text-left focus-visible:outline-none [&:focus-visible>span:first-child]:outline-[3px]">
        <span className={`${frame} aspect-[2/3]`}><Poster src={r.item.poster} name={r.item.name} /><PlayDot /></span>
        <Progress value={done} className="mt-2.5" />
        <span className="mt-2 block truncate text-[15px] font-semibold transition group-hover:text-accent-text">{r.item.name}</span>
        <span className="block truncate text-sm text-muted">{[ep, ep && done === 0 ? 'próximo episódio' : timeLeft(r)].filter(Boolean).join(', ') || r.item.group}</span>
      </button>
      <button onClick={() => lib.forget(r)} aria-label="Remover de continue assistindo" title="Remover de continue assistindo"
        className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-nav/75 transition hover:bg-nav md:opacity-0 md:focus-visible:opacity-100 md:group-hover:opacity-100"><X size={15} /></button>
    </div>
  )
}

export function Rail({ title, more, children }: { title: string; more?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const scroll = (d: number) => ref.current?.scrollBy({ left: d * ref.current.clientWidth * 0.85, behavior: 'smooth' })
  const arrow = 'hidden h-9 w-9 place-items-center rounded-full bg-surface transition hover:bg-surface2 md:grid'
  return (
    <section className="mb-10">
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <h2 className="truncate font-display text-xl font-bold tracking-tight md:text-2xl">{title}</h2>
        <div className="flex shrink-0 items-center gap-2">
          {more && <Link to={more} className="mr-1 rounded text-sm font-semibold text-accent-text hover:underline">Ver tudo</Link>}
          <button onClick={() => scroll(-1)} aria-label={`${title}: voltar`} tabIndex={-1} className={arrow}><ChevronLeft size={18} /></button>
          <button onClick={() => scroll(1)} aria-label={`${title}: avançar`} tabIndex={-1} className={arrow}><ChevronRight size={18} /></button>
        </div>
      </div>
      <div ref={ref} className="no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 pt-1 md:-mx-8 md:scroll-px-8 md:gap-5 md:px-8">{children}</div>
    </section>
  )
}

/** Linha de um programa que ainda vai passar, com o sino do lembrete. */
export function UpNext({ c, p }: { c: LiveChannel; p: Programme }) {
  const { source, reminders, remind } = useIptv()
  const on = source != null && reminders.has(reminderKey(source, c, p))
  const day = dayLabel(p.start)
  return (
    <button onClick={() => remind(c, p, true)} aria-pressed={on} title={on ? 'Remover lembrete' : 'Criar lembrete'} className="flex w-full items-center gap-4 rounded-xl bg-surface px-4 py-3 text-left transition hover:bg-surface2">
      <span className="w-12 shrink-0 text-sm tabular-nums text-muted">{hm(p.start)}{day !== 'hoje' && <span className="block text-xs">{day}</span>}</span>
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p.title}</span>{(p.sub || p.category || p.desc) && <span className="block truncate text-sm text-muted">{p.desc ?? p.sub ?? p.category}</span>}</span>
      {on ? <Check size={18} className="shrink-0 text-accent" /> : <Bell size={17} className="shrink-0 text-muted" />}
    </button>
  )
}
