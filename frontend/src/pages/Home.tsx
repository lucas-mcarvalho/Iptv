import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { CalendarDays, Heart, Play } from 'lucide-react'
import { api, type IptvHome, type LiveChannel, type LivePage } from '../api'
import { Art, LiveBadge, LiveCard, PosterCard, Progress, Rail, ResumeCard } from '../components/Cards'
import { btn, btnGhost, iconBtn, Notice, Skeleton } from '../components/ui'
import { useAsync } from '../hooks'
import { hm, look, mixed, nowOf, pct, useNow } from '../lib'
import { itemKey, liveItem, useIptv } from '../state/Iptv'

function Hero({ list, now }: { list: LiveChannel[]; now: number }) {
  const { watch, lib } = useIptv()
  const [i, setI] = useState(0)
  const [hold, setHold] = useState(false)
  useEffect(() => {
    if (hold || list.length < 2) return
    const t = setTimeout(() => setI((v) => (v + 1) % list.length), 9000)
    return () => clearTimeout(t)
  }, [i, hold, list.length])
  const c = list[i % list.length]
  const p = nowOf(c, now), fav = lib.has(liveItem(c))
  return (
    <section onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}
      className="relative flex h-[68svh] min-h-[480px] items-end overflow-hidden md:h-[76vh]" aria-label="Destaques no ar">
      <AnimatePresence initial={false}>
        <motion.div key={c.id} className="absolute inset-0" initial={{ opacity: 0, scale: 1.04 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.7 }}><Art c={c} p={p} big logo={false} /></motion.div>
      </AnimatePresence>
      <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/55 to-transparent" />
      <div className="absolute inset-0 hidden bg-gradient-to-r from-canvas/95 via-canvas/45 to-transparent md:block" />
      <div className="relative mx-auto w-full max-w-[1500px] px-4 pb-8 md:px-8 md:pb-14">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={c.id} className="max-w-2xl" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.3 }}>
            <LiveBadge />
            <h1 className="mt-3 line-clamp-3 text-balance font-display text-[2.1rem] font-bold leading-[1.05] tracking-tight md:text-6xl">{p?.title ?? c.name}</h1>
            <p className="mt-2 text-sm font-semibold md:text-base">{p ? `${c.name}, ${hm(p.start)} a ${hm(p.stop)}` : `Canal ${c.number}, ${look(c.genre).label}`}</p>
            {p?.desc && <p className="mt-1.5 line-clamp-2 max-w-xl text-sm text-fg/80 md:text-base">{p.desc}</p>}
            {p && <Progress value={pct(p, now)} className="mt-4 max-w-md" />}
          </motion.div>
        </AnimatePresence>
        <div className="mt-5 flex items-center gap-3">
          <button className={btn + ' flex-1 py-3 md:flex-none md:px-8'} onClick={() => watch(c.id)}><Play size={17} fill="currentColor" />Assistir</button>
          <Link to={`/guide?channel=${c.id}`} className={btnGhost + ' hidden py-3 md:inline-flex'}><CalendarDays size={17} />Ver na guia</Link>
          <button className={iconBtn} aria-pressed={fav} aria-label={fav ? 'Remover dos favoritos' : 'Favoritar'} onClick={() => lib.toggle(liveItem(c))}><Heart size={18} className={fav ? 'fill-accent text-accent-text' : ''} /></button>
          {list.length > 1 && <div className="ml-auto flex h-10 items-center gap-1">
            {list.map((x, n) => (
              <button key={x.id} onClick={() => setI(n)} aria-label={`Destaque ${n + 1}: ${nowOf(x, now)?.title ?? x.name}`} aria-current={n === i % list.length} className="rounded px-0.5 py-2">
                <span className={`block h-1.5 rounded-full transition-all duration-300 ${n === i % list.length ? 'w-6 bg-accent' : 'w-1.5 bg-fg/40 hover:bg-fg/70'}`} />
              </button>
            ))}
          </div>}
        </div>
      </div>
    </section>
  )
}

export default function Home() {
  const { source, lib } = useIptv()
  const now = useNow()
  const [tick, setTick] = useState(0)
  const onAir = useAsync(() => api<LivePage>(`/iptv/${source}/live?guide=true&limit=200`), [source, tick])
  const any = useAsync(() => api<LivePage>(`/iptv/${source}/live?limit=150`), [source])
  const vod = useAsync(() => api<IptvHome>(`/iptv/${source}/home`), [source])
  // a guia pode estar baixando na primeira visita; depois, renova os programas a cada 5 min
  useEffect(() => { const t = setTimeout(() => setTick((n) => n + 1), onAir.data?.guide.loading ? 4000 : 300_000); return () => clearTimeout(t) }, [onAir.data])

  const withGuide = useMemo(() => (onAir.data?.items ?? []).filter((c) => nowOf(c, now)), [onAir.data, now])
  const pool = withGuide.length >= 5 ? withGuide : [...withGuide, ...(any.data?.items ?? []).filter((c) => !withGuide.some((g) => g.id === c.id))]
  const rail = useMemo(() => mixed(pool, 24), [pool])
  const featured = useMemo(() => { const good = rail.filter((c) => nowOf(c, now)?.desc); return (good.length >= 3 ? good : rail).slice(0, 5) }, [rail, now])
  const byGenre = useMemo(() => (any.data?.genres ?? []).map((g) => ({ ...g, items: mixed(pool.filter((c) => c.genre === g.name), 20) })).filter((g) => g.items.length >= 4).slice(0, 5), [pool, any.data])
  const favs = lib.saved.filter((x) => x.type === 'LIVE')
  const waiting = (onAir.loading && !onAir.data) || (any.loading && !any.data)
  const rows = vod.data?.rows.filter((r) => r.type !== 'LIVE') ?? []

  return (
    <div>
      {waiting ? <Skeleton className="h-[68svh] min-h-[480px] rounded-none md:h-[76vh]" /> : featured.length > 0 ? <Hero key={source} list={featured} now={now} /> : <div className="h-24" />}
      <div className="mx-auto max-w-[1500px] px-4 md:px-8">
        {(onAir.error || any.error) && <div className="mb-8"><Notice text={(any.error ?? onAir.error)!} /></div>}
        <nav aria-label="Categorias" className="no-scrollbar -mx-4 mb-9 flex gap-2.5 overflow-x-auto px-4 py-1 md:-mx-8 md:px-8">
          {any.data?.genres.map((g) => (
            <Link key={g.name} to={`/channels?genre=${encodeURIComponent(g.name)}`} className="flex shrink-0 items-center rounded-xl bg-surface px-4 py-3 text-sm font-semibold transition hover:bg-surface2">
              {look(g.name).label}
            </Link>
          ))}
        </nav>
        {rail.length > 0 && <Rail title="No ar agora" more="/channels">{rail.map((c) => <LiveCard key={c.id} c={c} now={now} />)}</Rail>}
        {lib.resume.length > 0 && <Rail title="Continue assistindo" more="/saved">{lib.resume.map((r) => <ResumeCard key={itemKey(r.item)} r={r} />)}</Rail>}
        {favs.length > 0 && <Rail title="Canais favoritos" more="/saved">{favs.map((it) => <PosterCard key={it.id} it={it} />)}</Rail>}
        {byGenre.map((g) => <Rail key={g.name} title={look(g.name).label} more={`/channels?genre=${encodeURIComponent(g.name)}`}>{g.items.map((c) => <LiveCard key={c.id} c={c} now={now} genre={g.name} />)}</Rail>)}
        {rows.slice(0, 8).map((r) => (
          <Rail key={r.type + r.group} title={`${r.type === 'SERIES' ? 'Séries' : 'Filmes'}: ${r.group.replace(/^(filmes|s[ée]ries)\s*[|/:-]\s*/i, '')}`} more={`${r.type === 'SERIES' ? '/series' : '/movies'}?group=${encodeURIComponent(r.group)}`}>
            {r.items.map((it) => <PosterCard key={it.id} it={it} />)}
          </Rail>
        ))}
      </div>
    </div>
  )
}
