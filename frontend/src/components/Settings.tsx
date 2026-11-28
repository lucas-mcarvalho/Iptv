import { useEffect, useState } from 'react'
import { api, type ListLimits, type TmdbStatus } from '../api'
import { useAsync } from '../hooks'
import { useToast } from './Toast'
import { btn, btnGhost, input, Modal, Notice, Spinner } from './ui'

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
    <div className="mt-6 border-t border-line pt-5">
      <h3 className="mb-1 text-sm font-semibold">Informações dos filmes e séries</h3>
      <p className="mb-3 text-xs text-zinc-400">
        A sinopse, a direção e o elenco vêm do TMDB. Crie uma conta gratuita em{' '}
        <a className="text-accent-400 hover:underline" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">themoviedb.org</a>{' '}
        e cole a chave da API (v3) ou o token de leitura (v4).
      </p>
      {data && (
        <p className={`mb-3 text-xs ${data.configured ? 'text-emerald-400' : 'text-zinc-500'}`}>
          {data.configured ? (data.fromEnv ? 'Configurada pela variável TMDB_API_KEY.' : 'Chave configurada.') : 'Nenhuma chave configurada.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <input className={input + ' min-w-0 flex-1'} type="password" autoComplete="off" placeholder={data?.configured ? 'Nova chave (opcional)' : 'Chave do TMDB'}
          value={key} onChange={(e) => setKey(e.target.value)} />
        <button className={btn} disabled={busy || !key.trim()} onClick={() => save(key.trim())}>{busy ? 'Verificando…' : 'Salvar chave'}</button>
        {data?.configured && !data.fromEnv && <button className={btnGhost} disabled={busy} onClick={() => save('')}>Remover</button>}
      </div>
    </div>
  )
}

/** Configurações: tamanho mínimo e máximo aceitos ao baixar uma lista IPTV e a chave do TMDB. */
export default function Settings({ onClose }: { onClose: () => void }) {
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
      toast('Configurações salvas')
      onClose()
    } catch (e) { toast((e as Error).message, 'err') }
    finally { setBusy(false) }
  }

  return (
    <Modal title="Configurações" onClose={onClose}>
      {error && <div className="mb-4"><Notice text={error} /></div>}
      {loading ? <Spinner /> : data && (
        <>
          <h3 className="mb-1 text-sm font-semibold">Tamanho da lista</h3>
          <p className="mb-4 text-xs text-zinc-400">
            Listas fora desses limites são recusadas ao carregar. O mínimo ajuda a detectar quando o painel devolve uma página de erro
            em vez da lista (use 0 para desativar).
          </p>
          <div className="mb-5 grid grid-cols-2 gap-3">
            <label className="text-xs text-zinc-400">
              Mínimo (KB)
              <input className={input + ' mt-1'} type="number" min={0} step={1} value={minKb} onChange={(e) => setMinKb(e.target.value)} />
            </label>
            <label className="text-xs text-zinc-400">
              Máximo (MB, de {data.minMb} a {data.maxMb})
              <input className={input + ' mt-1'} type="number" min={data.minMb} max={data.maxMb} step={1} value={maxMb} onChange={(e) => setMaxMb(e.target.value)} />
            </label>
          </div>
          {invalid && minKb !== '' && maxMb !== '' && (
            <p className="mb-4 text-xs text-red-400">
              O máximo deve ficar entre {data.minMb} e {data.maxMb} MB, e o mínimo entre 0 KB e o máximo.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={btn} disabled={busy || invalid} onClick={save}>{busy ? 'Salvando…' : 'Salvar'}</button>
            <button className={btnGhost} onClick={() => { setMinKb('0'); setMaxMb(String(data.defaultMb)) }}>Restaurar padrão</button>
          </div>
        </>
      )}
      <TmdbKey />
    </Modal>
  )
}
