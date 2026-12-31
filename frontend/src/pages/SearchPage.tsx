import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api, type IptvPage, type LivePage } from '../api'
import { LiveCard, PosterCard, Rail } from '../components/Cards'
import { Empty, input, PageTitle, Spinner } from '../components/ui'
import { useAsync } from '../hooks'
import { look, useNow } from '../lib'
import { useIptv } from '../state/Iptv'

export default function SearchPage() {
  const { source } = useIptv()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const term = params.get('q') ?? ''
  useEffect(() => { setQ((v) => (v.trim() === term ? v : term)) }, [term])
  useEffect(() => { const t = setTimeout(() => { if (q.trim() !== term) setParams(q.trim() ? { q: q.trim() } : {}, { replace: true }) }, 350); return () => clearTimeout(t) }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  const genres = useAsync(() => api<LivePage>(`/iptv/${source}/live?limit=1`), [source])
  const found = useAsync(async () => {
    if (term.length < 2) return null
    const e = encodeURIComponent(term)
    const [live, movies, series] = await Promise.all([api<LivePage>(`/iptv/${source}/live?q=${e}&limit=30`), api<IptvPage>(`/iptv/${source}/items?type=MOVIE&q=${e}&limit=30`), api<IptvPage>(`/iptv/${source}/items?type=SERIES&q=${e}&limit=30`)])
    return { live, movies, series }
  }, [source, term])
  const r = found.data
  return (
    <div>
      <PageTitle>Buscar</PageTitle>
      <label className="relative mb-8 block max-w-2xl"><Search size={19} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder="Canal, programa ou filme" aria-label="Buscar" className={input + ' py-4 pl-12 text-base'} /></label>
      {term.length < 2 ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4">
          {genres.data?.genres.map((g) => (
            <Link key={g.name} to={`/channels?genre=${encodeURIComponent(g.name)}`} className="group relative flex aspect-[2/1] items-end overflow-hidden rounded-2xl p-4 font-display text-lg font-bold leading-tight tracking-tight text-white md:text-2xl">
              <img src={look(g.name).art} alt="" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105" /><span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" /><span className="relative">{look(g.name).label}</span>
            </Link>
          ))}
        </div>
      ) : found.loading ? <Spinner text="Buscando…" /> : r && r.live.total + r.movies.total + r.series.total > 0 ? (
        <>
          {r.live.total > 0 && <Rail title="Canais e programas no ar">{r.live.items.map((c) => <LiveCard key={c.id} c={c} now={now} />)}</Rail>}
          {r.movies.total > 0 && <Rail title="Filmes">{r.movies.items.map((it) => <PosterCard key={it.id} it={it} />)}</Rail>}
          {r.series.total > 0 && <Rail title="Séries">{r.series.items.map((it) => <PosterCard key={it.id} it={it} />)}</Rail>}
        </>
      ) : <Empty title="Nada encontrado" text={found.error ?? `Nenhum canal, programa, filme ou série com "${term}".`} />}
    </div>
  )
}
