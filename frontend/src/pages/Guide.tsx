import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { Bell, Check, Play } from 'lucide-react'
import { api, type LiveChannel, type LiveDetail, type LivePage, type Programme } from '../api'
import { Art, LiveBadge, NumberTile, Progress } from '../components/Cards'
import { btn, btnGhost, Empty, Notice, Pill, Pills, Sheet, Skeleton, Spinner, Toggle } from '../components/ui'
import { dayLabel, dayStart, hm, look, pct, useNow } from '../lib'
import { reminderKey } from '../state/reminders'
import { useIptv } from '../state/Iptv'

const DAY = 86_400_000, HALF = 1_800_000, PAGE = 40
type Pick = { c: LiveChannel; p: Programme }

/** Linha de um canal. Memorizada: a hora anda a cada 20 s e a grade tem milhares de blocos. */
const Row = memo(function Row({ c, from, to, ppm, col, minute, marks, onPick, onWatch, focus }: {
  c: LiveChannel; from: number; to: number; ppm: number; col: number; minute: number; marks: string; onPick: (x: Pick) => void; onWatch: (id: string) => void; focus: boolean
}) {
  const { source } = useIptv()
  return (
    <div className="lazy-row flex h-[68px]" data-channel={c.id}>
      <button onClick={() => onWatch(c.id)} title={`Assistir ${c.name}`} style={{ width: col }} className="focus-inset sticky left-0 z-20 flex shrink-0 items-center gap-3 bg-canvas pr-2 text-left">
        <NumberTile c={c} /><span className={`hidden min-w-0 truncate text-sm font-semibold md:block ${focus ? 'text-accent-text' : ''}`}>{c.name}</span>
      </button>
      <div className="relative flex-1">
        {c.programmes.map((p) => {
          const a = Math.max(p.start, from), b = Math.min(p.stop, to), w = ((b - a) / 60_000) * ppm - 4
          if (w < 4) return null
          const on = p.start <= minute && p.stop > minute, past = p.stop <= minute
          return (
            <button key={p.start} onClick={() => onPick({ c, p })} style={{ left: ((a - from) / 60_000) * ppm, width: w }}
              className={`focus-inset absolute inset-y-1 overflow-clip rounded-lg text-left transition-colors hover:bg-line ${on ? 'bg-surface2 shadow-[inset_3px_0_0_rgb(var(--accent))]' : 'bg-surface'} ${past ? 'opacity-50' : ''}`}>
              <span className="sticky inline-block max-w-full px-3" style={{ left: col }}>
                <span className="flex items-center gap-1.5 text-sm font-semibold"><span className="truncate">{p.title}</span>{marks.includes(`${source}|${c.number}|${p.start}`) && <Bell size={12} className="shrink-0 fill-accent text-accent-text" />}</span>
                <span className="block truncate text-xs text-muted">{hm(p.start)}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
})

function ProgrammePanel({ c, p, now, onClose }: Pick & { now: number; onClose: () => void }) {
  const { source, reminders, remind, watch } = useIptv()
  const [early, setEarly] = useState(true)
  const on = p.start <= now && p.stop > now, future = p.start > now
  const has = source != null && reminders.has(reminderKey(source, c, p))
  return (
    <Sheet onClose={onClose} label={p.title}>
      <div className="relative aspect-video w-full"><Art c={c} p={p} big />{on && <LiveBadge className="absolute left-4 top-4" />}</div>
      <div className="p-6">
        <div className="flex items-start gap-3.5">
          <NumberTile c={c} className="h-12 w-12 text-base" />
          <div className="min-w-0"><h2 className="font-display text-2xl font-bold leading-tight tracking-tight">{p.title}</h2><p className="mt-1 text-sm text-muted">{c.name}, {dayLabel(p.start)} das {hm(p.start)} às {hm(p.stop)}</p></div>
        </div>
        {on && <Progress value={pct(p, now)} className="mt-5" />}
        <p className="mt-5 text-sm leading-relaxed">{p.desc ?? p.sub ?? 'O guia não traz a descrição deste programa.'}</p>
        <div className="mt-6 space-y-3">
          {future && !has && <Toggle on={early} onChange={setEarly} label="Avisar 5 minutos antes" />}
          {on && <button className={btn + ' w-full py-3.5'} onClick={() => watch(c.id)}><Play size={16} fill="currentColor" />Assistir agora</button>}
          {future && <button className={(has ? btnGhost : btn) + ' w-full py-3.5'} onClick={() => { remind(c, p, early); if (!has) onClose() }}>{has ? <><Check size={16} />Remover lembrete</> : <><Bell size={16} />Criar lembrete</>}</button>}
          {!on && <button className={btnGhost + ' w-full py-3.5'} onClick={() => watch(c.id)}>Abrir {c.name}</button>}
          {future && <p className="text-xs text-muted">O aviso aparece enquanto o StreamHub IPTV estiver aberto neste aparelho.</p>}
        </div>
      </div>
    </Sheet>
  )
}

export default function Guide() {
  const { source, reminders, watch, setAdding } = useIptv()
  const [params] = useSearchParams()
  const target = params.get('channel')
  const now = useNow()
  const minute = Math.floor(now / 60_000) * 60_000
  const wide = matchMedia('(min-width: 768px)').matches
  const ppm = wide ? 6 : 4.4, col = wide ? 190 : 60
  const [day, setDay] = useState(0)
  const [genre, setGenre] = useState('')
  const [page, setPage] = useState<LivePage | null>(null)
  const [items, setItems] = useState<LiveChannel[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pick, setPick] = useState<Pick | null>(null)
  const [retry, setRetry] = useState(0)
  const box = useRef<HTMLDivElement>(null), end = useRef<HTMLDivElement>(null), busy = useRef(false)

  // "Hoje" começa meia hora antes de agora; os outros dias, à meia-noite
  const from = useMemo(() => (day === 0 ? Math.floor(Date.now() / HALF) * HALF - HALF : dayStart(Date.now()) + day * DAY), [day])
  const to = day === 0 ? Math.max(dayStart(from) + DAY + 6 * 3_600_000, from + 12 * 3_600_000) : from + DAY
  const url = useCallback((offset: number) => `/iptv/${source}/live?guide=true&from=${from}&to=${to}&offset=${offset}&limit=${PAGE}${genre ? `&genre=${encodeURIComponent(genre)}` : ''}`, [source, from, to, genre])

  useEffect(() => {
    let live = true
    setItems([]); setPage(null); busy.current = true
    Promise.all([api<LivePage>(url(0)), target && !genre ? api<LiveDetail>(`/iptv/${source}/live/${target}`).catch(() => null) : null]).then(([p, t]) => {
      if (!live) return
      const own = t?.channel.guide ? t.channel : null // o canal pedido em "Ver na guia" vem no topo
      setPage(p); setItems(own ? [own, ...p.items.filter((c) => c.number !== own.number)] : p.items); setError(null)
    }).catch((e) => live && setError(e.message)).finally(() => { if (live) busy.current = false })
    return () => { live = false }
  }, [url, retry, target, genre, source])
  useEffect(() => { if (!page?.guide.loading) return; const t = setTimeout(() => setRetry((n) => n + 1), 4000); return () => clearTimeout(t) }, [page])
  useLayoutEffect(() => { if (box.current) box.current.scrollLeft = 0 }, [from, genre])

  const loaded = useRef(0)
  loaded.current = items.length
  useEffect(() => {
    const el = end.current
    if (!el || !page || items.length >= page.total) return
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting || busy.current) return
      busy.current = true
      const at = Math.ceil(loaded.current / PAGE) * PAGE
      if (at >= page.total) return
      api<LivePage>(url(at)).then((p) => setItems((l) => [...l, ...p.items.filter((c) => !l.some((x) => x.id === c.id))])).catch(() => {}).finally(() => { busy.current = false })
    }, { root: box.current, rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [page, items.length, url])

  const onWatch = useCallback((id: string) => watch(id), [watch])
  const watchRef = useRef(onWatch); watchRef.current = onWatch
  const stableWatch = useCallback((id: string) => watchRef.current(id), [])
  const marks = reminders.list.map((r) => r.key).join(' ')
  const slots = Array.from({ length: Math.ceil((to - from) / HALF) }, (_, i) => from + i * HALF)
  const width = col + ((to - from) / 60_000) * ppm
  const line = now >= from && now < to ? col + ((now - from) / 60_000) * ppm : null
  const days = Array.from({ length: 5 }, (_, i) => dayStart(Date.now()) + i * DAY)

  return (
    <div className="flex h-[calc(100dvh-5.5rem)] flex-col md:h-[calc(100dvh-6.5rem)]">
      <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
        <h1 className="font-display text-3xl font-bold tracking-tight md:text-4xl">Guia</h1>
        <Pills>{days.map((d, i) => <Pill key={d} active={day === i} onClick={() => setDay(i)}>{i === 0 ? 'Hoje' : dayLabel(d + 1)[0].toUpperCase() + dayLabel(d + 1).slice(1)}</Pill>)}</Pills>
      </div>
      {page && page.genres.length > 1 && <div className="mb-3"><Pills><Pill active={!genre} onClick={() => setGenre('')}>Todos</Pill>{page.genres.map((g) => <Pill key={g.name} active={genre === g.name} onClick={() => setGenre(g.name)}>{look(g.name).label}</Pill>)}</Pills></div>}
      {error && <Notice text={error} />}
      {!page && !error && <div className="space-y-2">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[60px] rounded-lg" />)}</div>}
      {page && !items.length && (page.guide.loading ? <Spinner text="Baixando a programação…" />
        : <Empty title="Sem programação" text={page.guide.error ?? (page.guide.guides ? 'O guia não tem horários para estes canais neste dia.' : 'Adicione um guia XMLTV (.xml ou .xml.gz) para ver os horários dos canais.')}>
          {!page.guide.guides && <button className={btn} onClick={() => setAdding(true)}>Adicionar guia</button>}
        </Empty>)}
      {items.length > 0 && (
        <div ref={box} className="no-scrollbar relative -mx-4 flex-1 overflow-auto pl-4 md:mx-0 md:pl-0" style={{ scrollPaddingLeft: col + 8, scrollPaddingTop: 44 }}>
          <div className="relative" style={{ width }}>
            <div className="sticky top-0 z-30 flex h-9 items-center bg-canvas text-xs tabular-nums text-muted">
              <span className="sticky left-0 z-10 h-full shrink-0 bg-canvas" style={{ width: col }} />
              {slots.map((t) => <span key={t} className="shrink-0" style={{ width: 30 * ppm }}>{Math.abs(now - t - 240_000) > 540_000 && hm(t)}</span>)}
              {line != null && <span className="absolute -translate-x-1/2 rounded-md bg-accent px-1.5 py-1 font-bold leading-none text-onaccent" style={{ left: line }}>{hm(now)}</span>}
            </div>
            {items.map((c) => <Row key={c.id} c={c} from={from} to={to} ppm={ppm} col={col} minute={minute} marks={marks} onPick={setPick} onWatch={stableWatch} focus={c.id === target} />)}
            {line != null && <span className="pointer-events-none absolute bottom-0 top-9 z-10 w-0.5 bg-accent" style={{ left: line }} />}
            <div ref={end} className="h-6" />
          </div>
        </div>
      )}
      <AnimatePresence>{pick && <ProgrammePanel {...pick} now={now} onClose={() => setPick(null)} />}</AnimatePresence>
    </div>
  )
}
