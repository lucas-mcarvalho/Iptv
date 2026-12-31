import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { api, type IptvItem, type IptvPage } from '../api'
import { PosterCard } from '../components/Cards'
import { btnGhost, Empty, input, Notice, PageTitle, Pill, Pills, Skeleton } from '../components/ui'
import { useIptv } from '../state/Iptv'

const PAGE = 60
export const POSTERS = 'grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 sm:gap-x-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7'

export default function Browse({ type }: { type: 'MOVIE' | 'SERIES' }) {
  const { source } = useIptv()
  const title = type === 'MOVIE' ? 'Filmes' : 'Séries'
  const [params, setParams] = useSearchParams()
  const group = params.get('group') ?? ''
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const [items, setItems] = useState<IptvItem[]>([])
  const [page, setPage] = useState<IptvPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 350); return () => clearTimeout(t) }, [q])
  const load = (offset: number, alive = () => true) => {
    setLoading(true)
    const qs = new URLSearchParams({ type, offset: String(offset), limit: String(PAGE), ...(group && { group }), ...(term && { q: term }) })
    api<IptvPage>(`/iptv/${source}/items?${qs}`).then((p) => { if (!alive()) return; setPage(p); setItems((l) => (offset ? [...l, ...p.items] : p.items)); setError(null) })
      .catch((e) => alive() && setError(e.message)).finally(() => alive() && setLoading(false))
  }
  useEffect(() => { let on = true; load(0, () => on); return () => { on = false } }, [source, type, group, term]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-x-6">
        <PageTitle sub={page ? `${page.total.toLocaleString('pt-BR')} ${title.toLowerCase()}${group ? ` em ${group}` : ''}` : ' '}>{title}</PageTitle>
        <label className="relative mb-5 w-full sm:w-72"><Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar em ${title.toLowerCase()}`} aria-label={`Buscar em ${title.toLowerCase()}`} className={input + ' pl-10'} /></label>
      </div>
      {page && page.groups.length > 1 && <div className="mb-6"><Pills><Pill active={!group} onClick={() => setParams({}, { replace: true })}>Todos</Pill>{page.groups.map((g) => <Pill key={g.name} active={group === g.name} count={g.count} onClick={() => setParams({ group: g.name }, { replace: true })}>{g.name}</Pill>)}</Pills></div>}
      {error && <Notice text={error} />}
      <div className={POSTERS}>
        {items.map((it) => <PosterCard key={it.id} it={it} fluid />)}
        {loading && !items.length && Array.from({ length: 14 }, (_, i) => <Skeleton key={i} className="aspect-[2/3]" />)}
      </div>
      {!loading && !items.length && !error && <Empty title="Nada encontrado" text={term ? `Nenhum resultado para "${term}".` : `Esta lista não tem ${title.toLowerCase()}.`} />}
      {page && items.length < page.total && items.length > 0 && <div className="mt-10 text-center"><button className={btnGhost + ' px-6'} disabled={loading} onClick={() => load(items.length)}>{loading ? 'Carregando…' : `Mostrar mais (${(page.total - items.length).toLocaleString('pt-BR')})`}</button></div>}
    </div>
  )
}
