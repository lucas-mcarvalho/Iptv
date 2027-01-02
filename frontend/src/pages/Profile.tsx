import { useEffect, useState, type ReactNode } from 'react'
import { Bell, CalendarDays, Check, ListVideo, LogOut, Pencil, Plus, Power, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, auth, type ChannelSource, type ListLimits, type TmdbStatus } from '../api'
import { NumberTile } from '../components/Cards'
import { useToast } from '../components/Toast'
import { btn, btnGhost, input, Modal, Notice, PageTitle, Spinner } from '../components/ui'
import { useAsync } from '../hooks'
import { dayLabel, hm } from '../lib'
import { useIptv } from '../state/Iptv'
import { ACCENTS, setLook, THEMES, useLook } from '../theme'

function Box({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="rounded-3xl bg-surface p-5 md:p-6"><div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-display text-xl font-bold tracking-tight">{title}</h2>{action}</div>{children}</section>
}

/** O endereço atual não aparece, porque costuma trazer usuário e senha. */
function EditList({ s, onClose, onDone }: { s: ChannelSource; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [name, setName] = useState(s.name)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await api(`/channels/sources/${s.id}`, { method: 'PUT', json: { name, url: url.trim() || undefined } }); toast('Lista salva'); onDone() }
    catch (e) { toast((e as Error).message, 'err'); setBusy(false) }
  }
  return (
    <Modal title="Editar lista" onClose={onClose}>
      <label className="text-sm text-muted">Nome<input className={input + ' mb-3 mt-1'} value={name} onChange={(e) => setName(e.target.value)} /></label>
      {s.kind !== 'TEXT' && <label className="text-sm text-muted">{s.kind === 'STALKER' ? 'Novo portal' : 'Novo link'} (vazio: continua o atual)<input className={input + ' mb-2 mt-1'} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://…" /></label>}
      <p className="mb-4 text-xs text-muted">Ao trocar o link, os favoritos e o que você estava assistindo continuam.</p>
      <button className={btn} disabled={busy || !name.trim()} onClick={save}>{busy ? 'Salvando…' : 'Salvar'}</button>
    </Modal>
  )
}

function Sources() {
  const { src, setAdding } = useIptv()
  const toast = useToast()
  const remove = async (s: ChannelSource) => {
    if (!confirm(`Remover "${s.name}"?`)) return
    try { await api(`/channels/sources/${s.id}`, { method: 'DELETE' }); if (src.current?.id === s.id) src.pick(null); src.reload(); toast('Removida') } catch (e) { toast((e as Error).message, 'err') }
  }
  const [editing, setEditing] = useState<ChannelSource | null>(null)
  const toggle = async (s: ChannelSource) => {
    try { await api(`/channels/sources/${s.id}`, { method: 'PUT', json: { enabled: !s.enabled } }); src.reload(); toast(s.enabled ? `${s.name} desligada` : `${s.name} ligada`) } catch (e) { toast((e as Error).message, 'err') }
  }
  const tool = 'grid h-11 w-9 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-surface2 hover:text-fg'
  const bin = (s: ChannelSource) => <button onClick={() => remove(s)} aria-label={`Remover ${s.name}`} title="Remover" className="grid h-11 w-9 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-surface2 hover:text-bad"><Trash2 size={16} /></button>
  return (
    <Box title="Listas e guia" action={<button className={btnGhost} onClick={() => setAdding(true)}><Plus size={16} />Adicionar</button>}>
      {src.error && <Notice text={src.error} />}
      {src.lists.length > 1 && <p className="mb-3 text-sm text-muted">Os canais de todas as listas ligadas aparecem juntos, e cada um abre pela lista que estiver melhor. A lista marcada é a dos filmes e séries.</p>}
      <div className="space-y-1.5">
        {src.lists.map((s) => { const on = s.id === src.current?.id; return (
          <div key={s.id} className="flex items-center gap-1">
            <button onClick={() => src.pick(s.id)} disabled={!s.enabled} aria-pressed={on} className={`flex min-w-0 flex-1 disabled:opacity-50 items-center gap-3 rounded-xl px-4 py-3 text-left text-sm font-semibold transition ${on ? 'bg-accent text-onaccent' : 'bg-surface2/60 hover:bg-surface2'}`}><ListVideo size={17} className="shrink-0" /><span className="truncate">{s.name}{s.enabled ? '' : ' (desligada)'}</span>{on && <Check size={17} className="ml-auto shrink-0" />}</button>
            <button onClick={() => toggle(s)} aria-pressed={s.enabled} aria-label={`${s.enabled ? 'Desligar' : 'Ligar'} ${s.name}`} title={s.enabled ? 'Desligar' : 'Ligar'} className={tool}><Power size={16} className={s.enabled ? 'text-accent-text' : ''} /></button>
            <button onClick={() => setEditing(s)} aria-label={`Editar ${s.name}`} title="Editar" className={tool}><Pencil size={15} /></button>{bin(s)}
          </div>) })}
        {src.guides.map((s) => <div key={s.id} className="flex items-center gap-1"><div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-4 py-3 text-sm"><CalendarDays size={17} className="shrink-0 text-accent" /><span className="truncate"><b className="font-semibold">{s.name}</b> <span className="text-muted">guia de programação</span></span></div>{bin(s)}</div>)}
      </div>
      {editing && <EditList s={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); src.reload() }} />}
    </Box>
  )
}

function Reminders() {
  const { reminders, source, watch } = useIptv()
  return (
    <Box title="Lembretes">
      {!reminders.list.length ? <p className="text-sm text-muted">Nenhum lembrete. Escolha um programa na <Link to="/guide" className="font-semibold text-accent-text hover:underline">Guia</Link> para ser avisado.</p> : (
        <div className="space-y-1.5">{reminders.list.map((r) => (
          <div key={r.key} className="flex items-center gap-1">
            <button disabled={r.source !== source} onClick={() => watch(r.channelId)} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl bg-surface2/60 p-2.5 text-left transition enabled:hover:bg-surface2"><NumberTile c={r} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{r.title}</span><span className="block truncate text-sm text-muted">{r.channel}, {dayLabel(r.start)} às {hm(r.start)}</span></span><Bell size={15} className={`ml-auto mr-2 shrink-0 ${r.done ? 'text-muted' : 'fill-accent text-accent-text'}`} /></button>
            <button onClick={() => reminders.remove(r.key)} aria-label={`Remover lembrete de ${r.title}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted transition hover:bg-surface2 hover:text-bad"><Trash2 size={16} /></button>
          </div>))}</div>
      )}
    </Box>
  )
}

/** Chave do TMDB: sinopse, direção e elenco nos detalhes de filmes e séries. */
function TmdbKey() {
  const toast = useToast()
  const { data, setData } = useAsync(() => api<TmdbStatus>('/metadata/tmdb'), [])
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (value: string) => {
    setBusy(true)
    try {
      setData(await api<TmdbStatus>('/metadata/tmdb', { method: 'PUT', json: { key: value } }))
      setKey('')
      toast(value ? 'Chave do TMDB salva' : 'Chave do TMDB removida')
    } catch (e) { toast((e as Error).message, 'err') }
    finally { setBusy(false) }
  }
  return (
    <Box title="Informações dos filmes e séries">
      <p className="mb-3 text-sm text-muted">
        A sinopse, a direção e o elenco vêm do TMDB. Crie uma conta gratuita em{' '}
        <a className="text-accent-text hover:underline" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">themoviedb.org</a>{' '}
        e cole a chave da API (v3) ou o token de leitura (v4).
      </p>
      {data && (
        <p className={`mb-3 text-xs ${data.configured ? 'text-accent' : 'text-muted'}`}>
          {data.configured ? (data.fromEnv ? 'Configurada pela variável TMDB_API_KEY.' : 'Chave configurada.') : 'Nenhuma chave configurada.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <input className={input + ' min-w-0 flex-1'} type="password" autoComplete="off" placeholder={data?.configured ? 'Nova chave (opcional)' : 'Chave do TMDB'}
          value={key} onChange={(e) => setKey(e.target.value)} />
        <button className={btn} disabled={busy || !key.trim()} onClick={() => save(key.trim())}>{busy ? 'Verificando…' : 'Salvar chave'}</button>
        {data?.configured && !data.fromEnv && <button className={btnGhost} disabled={busy} onClick={() => save('')}>Remover</button>}
      </div>
    </Box>
  )
}

/** Tamanho mínimo e máximo aceitos ao baixar uma lista. */
function Limits() {
  const toast = useToast()
  const { data, loading, error } = useAsync(() => api<ListLimits>('/channels/settings'), [])
  const [minKb, setMinKb] = useState('')
  const [maxMb, setMaxMb] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (data) { setMinKb(String(data.minListKb)); setMaxMb(String(data.maxListMb)) } }, [data])

  const min = Number(minKb), max = Number(maxMb)
  const invalid = !data || !Number.isInteger(min) || !Number.isInteger(max) || min < 0
    || max < data.minMb || max > data.maxMb || min >= max * 1024

  const save = async () => {
    setBusy(true)
    try {
      await api<ListLimits>('/channels/settings', { method: 'PUT', json: { minListKb: min, maxListMb: max } })
      toast('Limites salvos')
    } catch (e) { toast((e as Error).message, 'err') }
    finally { setBusy(false) }
  }

  return (
    <Box title="Tamanho da lista">
      {error && <div className="mb-4"><Notice text={error} /></div>}
      {loading ? <Spinner /> : data && (
        <>
          <p className="mb-4 text-sm text-muted">
            Listas fora desses limites são recusadas ao carregar. O mínimo ajuda a detectar quando o painel devolve uma página de erro
            em vez da lista (use 0 para desativar).
          </p>
          <div className="mb-5 grid grid-cols-2 gap-3">
            <label className="text-sm text-muted">
              Mínimo (KB)
              <input className={input + ' mt-1'} type="number" min={0} step={1} value={minKb} onChange={(e) => setMinKb(e.target.value)} />
            </label>
            <label className="text-sm text-muted">
              Máximo (MB, de {data.minMb} a {data.maxMb})
              <input className={input + ' mt-1'} type="number" min={data.minMb} max={data.maxMb} step={1} value={maxMb} onChange={(e) => setMaxMb(e.target.value)} />
            </label>
          </div>
          {invalid && minKb !== '' && maxMb !== '' && (
            <p className="mb-4 text-xs text-bad">
              O máximo deve ficar entre {data.minMb} e {data.maxMb} MB, e o mínimo entre 0 KB e o máximo.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={btn} disabled={busy || invalid} onClick={save}>{busy ? 'Salvando…' : 'Salvar'}</button>
            <button className={btnGhost} onClick={() => { setMinKb('0'); setMaxMb(String(data.defaultMb)) }}>Restaurar padrão</button>
          </div>
        </>
      )}
    </Box>
  )
}

/** Personalização: tema de fundo e cor de destaque, como nos apps do StreamHub. */
function Appearance() {
  const l = useLook()
  return (
    <Box title="Personalização">
      <p className="mb-2 text-sm font-semibold">Tema de fundo</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {THEMES.map((t) => (
          <button key={t.id} onClick={() => setLook({ theme: t.id })} aria-pressed={l.theme === t.id} className={`rounded-xl border-2 p-2.5 text-left transition ${l.theme === t.id ? 'border-accent' : 'border-transparent bg-surface2/60 hover:bg-surface2'}`}>
            <span className="block h-11 rounded-lg p-2 ring-1 ring-line" style={{ background: t.bg }}><span className="block h-2 w-8 rounded-full bg-accent" /></span>
            <span className="mt-2 flex items-center gap-1 text-sm font-semibold">{t.name}{l.theme === t.id && <Check size={14} className="text-accent-text" />}</span>
            <span className="block text-xs leading-tight text-muted">{t.hint}</span>
          </button>
        ))}
      </div>
      <p className="mb-3 mt-5 text-sm font-semibold">Cor de destaque</p>
      <div className="grid grid-cols-5 gap-3">
        {ACCENTS.map((a) => { const on = l.accent === a.id; const c = `rgb(${a.rgb.join(' ')})`; return (
          <button key={a.id} onClick={() => setLook({ accent: a.id })} aria-pressed={on} className="flex flex-col items-center gap-1.5 rounded-xl py-1">
            <span className="grid h-11 w-11 place-items-center rounded-full transition" style={{ background: c, boxShadow: on ? `0 0 0 3px rgb(var(--surface)), 0 0 0 6px ${c}` : undefined }}>{on && <Check size={19} className="text-white drop-shadow" />}</span>
            <span className={`text-xs ${on ? 'font-bold' : 'text-muted'}`}>{a.name}</span>
          </button>) })}
      </div>
    </Box>
  )
}

export default function Profile() {
  const logout = () => { auth.clear(); window.dispatchEvent(new Event('streamhub:logout')) }
  return (
    <div className="mx-auto max-w-5xl">
      <PageTitle>Perfil</PageTitle>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4"><Sources /><Reminders /></div>
        <div className="space-y-4"><Appearance /><TmdbKey /><Limits /><button className={btnGhost + ' w-full py-3.5'} onClick={logout}><LogOut size={16} />Sair</button></div>
      </div>
      <p className="mt-8 text-sm text-muted">Use apenas listas IPTV que você tem direito de assistir.</p>
    </div>
  )
}
