import { useState } from 'react'
import { PosterCard, ResumeCard } from '../components/Cards'
import { Empty, PageTitle, Pill, Pills } from '../components/ui'
import { itemKey, useIptv } from '../state/Iptv'
import { POSTERS } from './Browse'

const TYPES = [['LIVE', 'Canais'], ['MOVIE', 'Filmes'], ['SERIES', 'Séries']] as const

export default function Saved() {
  const { lib } = useIptv()
  const [tab, setTab] = useState('')
  const h2 = 'mb-4 font-display text-xl font-bold tracking-tight md:text-2xl'
  return (
    <div>
      <PageTitle>Favoritos</PageTitle>
      {lib.saved.length > 0 && <div className="mb-7"><Pills><Pill active={!tab} count={lib.saved.length} onClick={() => setTab('')}>Todos</Pill>{TYPES.map(([t, l]) => { const n = lib.saved.filter((x) => x.type === t).length; return n > 0 && <Pill key={t} active={tab === t} count={n} onClick={() => setTab(t)}>{l}</Pill> })}</Pills></div>}
      {!tab && lib.resume.length > 0 && <section className="mb-10"><h2 className={h2}>Continue assistindo</h2><div className={POSTERS}>{lib.resume.map((r) => <ResumeCard key={itemKey(r.item)} r={r} fluid />)}</div></section>}
      {TYPES.filter(([t]) => !tab || t === tab).map(([t, l]) => {
        const items = lib.saved.filter((x) => x.type === t)
        return items.length > 0 && <section key={t} className="mb-10"><h2 className={h2}>{l}</h2><div className={t === 'LIVE' ? 'grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5' : POSTERS}>{items.map((it) => <PosterCard key={it.id} it={it} fluid />)}</div></section>
      })}
      {!lib.saved.length && !lib.resume.length && <Empty title="Nada por aqui ainda" text="Toque no coração de um canal, filme ou série para guardar nesta página." />}
    </div>
  )
}
