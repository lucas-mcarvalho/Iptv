import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, type LiveChannel, type LivePage } from '../api'
import { LiveCard } from '../components/Cards'
import { btnGhost, Empty, input, Notice, PageTitle, Pill, Pills, Skeleton } from '../components/ui'
import { look, useNow } from '../lib'
import { useIptv } from '../state/Iptv'

const PAGE = 60

export default function Channels() {
  const { source } = useIptv()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const genre = params.get('genre') ?? '', group = params.get('group') ?? ''
  const [items, setItems] = useState<LiveChannel[]>([])
  const [page, setPage] = useState<LivePage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = (offset: number, alive = () => true) => {
    setLoading(true)
    const qs = new URLSearchParams({ offset: String(offset), limit: String(PAGE), ...(genre && { genre }), ...(group && { group }) })
    api<LivePage>(`/iptv/${source}/live?${qs}`).then((p) => { if (!alive()) return; setPage(p); setItems((l) => (offset ? [...l, ...p.items] : p.items)); setError(null) })
      .catch((e) => alive() && setError(e.message)).finally(() => alive() && setLoading(false))
  }
  useEffect(() => { let on = true; setItems([]); load(0, () => on); return () => { on = false } }, [source, genre, group]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: 'genre' | 'group', v: string) => setParams(v ? { [k]: v } : {}, { replace: true })
  return (
    <div>
      <PageTitle sub={page ? `${page.total.toLocaleString('pt-BR')} canais${group ? ` em ${group}` : genre ? ` de ${look(genre).label.toLowerCase()}` : ''}` : ' '}>Canais</PageTitle>
      <div className="mb-3"><Pills>
        <Pill active={!genre && !group} onClick={() => set('genre', '')}>Todos</Pill>
        {page?.genres.map((g) => <Pill key={g.name} active={genre === g.name} count={g.count} onClick={() => set('genre', g.name)}>{look(g.name).label}</Pill>)}
      </Pills></div>
      {page && page.groups.length > 1 && (
        <label className="mb-6 block max-w-xs text-sm text-muted">Grupo da lista
          <select className={input + ' mt-1'} value={group} onChange={(e) => set('group', e.target.value)}><option value="">Todos os grupos</option>{page.groups.map((g) => <option key={g.name} value={g.name}>{g.name} ({g.count})</option>)}</select>
        </label>
      )}
      {error && <Notice text={error} />}
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {items.map((c) => <LiveCard key={c.id} c={c} now={now} fluid genre={genre} />)}
        {loading && !items.length && Array.from({ length: 15 }, (_, i) => <Skeleton key={i} className="aspect-video" />)}
      </div>
      {!loading && !items.length && !error && <Empty title="Nenhum canal aqui" text="Escolha outra categoria ou outro grupo da lista." />}
      {page && items.length < page.total && items.length > 0 && <div className="mt-10 text-center"><button className={btnGhost + ' px-6'} disabled={loading} onClick={() => load(items.length)}>{loading ? 'Carregando…' : `Mostrar mais (${(page.total - items.length).toLocaleString('pt-BR')})`}</button></div>}
    </div>
  )
}
