import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { CalendarDays, Heart } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, type LiveChannel, type LiveDetail, type LivePage } from '../api'
import { NumberTile, UpNext } from '../components/Cards'
import LivePlayer from '../components/LivePlayer'
import { btnGhost, Notice, Pill, Pills, Skeleton } from '../components/ui'
import { useAsync } from '../hooks'
import { hm, liveAsChannel, look, nowOf, optionLabel, useNow } from '../lib'
import { liveItem, useIptv } from '../state/Iptv'
import { useBest } from '../state/useBest'

export default function Watch() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const genre = params.get('genre') ?? ''
  const { source, lib } = useIptv()
  const go = useNavigate()
  const now = useNow()
  const { data: page } = useAsync(() => api<LivePage>(`/iptv/${source}/live?limit=500${genre ? `&genre=${encodeURIComponent(genre)}` : ''}`), [source, genre])
  const detail = useAsync(() => api<LiveDetail>(`/iptv/${source}/live/${id}`), [source, id])
  const list = page?.items ?? []
  // o canal da lista já aparece enquanto a programação completa carrega
  const d = detail.data?.channel.id === id ? detail.data : null
  const current: LiveChannel | undefined = d?.channel ?? list.find((c) => c.id === id)
  const best = useBest(source, d)
  // enquanto procura a melhor lista não há endereço: o player espera
  const player = useMemo(() => (current ? { ...liveAsChannel(current), playUrl: best.option?.playUrl ?? '', hls: best.option?.hls ?? true, direct: best.option?.direct ?? false } : null),
    [current?.main, best.option?.playUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (c: { id: string }) => go(`/watch/${c.id}${genre ? `?genre=${encodeURIComponent(genre)}` : ''}`, { replace: true })
  const at = list.findIndex((c) => c.number === current?.number)
  const step = (n: number) => list.length && pick(list[((at < 0 ? 0 : at + n) + list.length) % list.length])
  const p = current && nowOf(current, now)
  const next = d?.channel.programmes.filter((x) => x.start > now).slice(0, 8) ?? []
  const fav = !!current && lib.has(liveItem(current))

  const side = useRef<HTMLDivElement>(null)
  const [moved, setMoved] = useState(false)
  useEffect(() => { setMoved(false) }, [genre, source])
  useEffect(() => {
    const box = side.current, el = box?.querySelector<HTMLElement>('[aria-current=true]')
    if (!box || !el) return
    const top = el.offsetTop - box.offsetTop
    if (!moved || top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: top - box.clientHeight / 3, behavior: moved ? 'smooth' : 'auto' })
    setMoved(true)
  }, [list.length, current?.number]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        <div className="-mx-4 sm:mx-0">
          {player && current ? <LivePlayer channel={player} favorite={fav} onFavorite={() => lib.toggle(liveItem(current))} onPrev={list.length > 1 ? () => step(-1) : undefined} onNext={list.length > 1 ? () => step(1) : undefined}
            live={{ current, list, now, onPick: pick, best }} /> : detail.error ? <div className="px-4 sm:px-0"><Notice text={detail.error} /></div> : <Skeleton className="aspect-video sm:rounded-3xl" />}
        </div>
        {current && (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <NumberTile c={current} on className="h-14 w-14 text-lg" />
              <div className="min-w-0 flex-1"><h1 className="font-display text-2xl font-bold leading-tight tracking-tight md:text-3xl">{p?.title ?? current.name}</h1>
                <p className="mt-0.5 text-sm text-muted">{p ? `${current.name}, ${hm(p.start)} a ${hm(p.stop)}` : look(current.genre).label}</p></div>
              <div className="flex w-full gap-2.5 sm:w-auto">
                <button className={btnGhost + ' flex-1'} aria-pressed={fav} onClick={() => lib.toggle(liveItem(current))}><Heart size={16} className={fav ? 'fill-accent text-accent-text' : ''} />{fav ? 'Favorito' : 'Favoritar'}</button>
                {current.guide && <Link to={`/guide?channel=${current.id}`} className={btnGhost + ' flex-1 whitespace-nowrap'}><CalendarDays size={16} />Ver na guia</Link>}
              </div>
            </div>
            {p?.desc && <p className="mt-4 max-w-3xl text-sm leading-relaxed text-fg/85 md:text-[15px]">{p.desc}</p>}
            {best.options.length > 1 && (
              <section className="mt-6"><h2 className="mb-2 font-display text-lg font-bold tracking-tight">{best.lists > 1 ? 'Lista e qualidade' : 'Versões deste canal'}</h2>
                <Pills>
                  <Pill active={!best.manual} onClick={best.auto}>Automático</Pill>
                  {best.options.map((v) => <Pill key={v.id} active={best.manual && v.id === best.option?.id} onClick={() => best.pick(v.id)}>{optionLabel(v, best.lists)}{!best.manual && v.id === best.option?.id ? ' (em uso)' : ''}</Pill>)}
                </Pills></section>
            )}
            {next.length > 0 && <section className="mt-7"><h2 className="mb-3 font-display text-xl font-bold tracking-tight">A seguir em {current.name}</h2><div className="grid gap-2 xl:grid-cols-2">{next.map((x) => <UpNext key={x.start} c={current} p={x} />)}</div></section>}
          </>
        )}
      </div>
      <aside className="flex min-h-0 flex-col rounded-3xl bg-nav p-4 lg:sticky lg:top-24 lg:h-[calc(100dvh-7.5rem)]" aria-label="Canais no ar">
        <h2 className="mb-3 px-1 font-display text-xl font-bold tracking-tight">Canais no ar</h2>
        {page && page.genres.length > 1 && (
          <div className="no-scrollbar mb-2 flex shrink-0 gap-1.5 overflow-x-auto pb-1">
            {['', ...page.genres.map((g) => g.name)].map((g) => <button key={g} onClick={() => setParams(g ? { genre: g } : {}, { replace: true })} aria-pressed={g === genre} className={`focus-inset shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${g === genre ? 'bg-accent text-onaccent' : 'bg-surface hover:bg-surface2'}`}>{g ? look(g).label : 'Todos'}</button>)}
          </div>
        )}
        <div ref={side} className="no-scrollbar max-h-[60vh] flex-1 overflow-y-auto lg:max-h-none">
          {!page && Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="mb-2 h-14" />)}
          {list.map((c) => {
            const on = c.number === current?.number, x = nowOf(c, now)
            return (
              <button key={c.id} aria-current={on} onClick={() => pick(c)} className={`lazy-row focus-inset relative flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition ${on ? 'bg-surface2' : 'hover:bg-surface'}`}>
                {on && <span className="absolute inset-y-3 left-0 w-1 rounded-full bg-accent" />}
                <NumberTile c={c} on={on} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{x?.title ?? c.name}</span><span className="block truncate text-xs text-muted">{x ? c.name : look(c.genre).label}</span></span>
              </button>
            )
          })}
        </div>
      </aside>
    </div>
  )
}
