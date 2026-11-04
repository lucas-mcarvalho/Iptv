import { useEffect, useState } from 'react'
import { api, type ListLimits } from '../api'
import { useAsync } from '../hooks'
import { useToast } from './Toast'
import { btn, btnGhost, input, Modal, Notice, Spinner } from './ui'

/** Configurações: tamanho mínimo e máximo aceitos ao baixar uma lista IPTV. */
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
    </Modal>
  )
}
