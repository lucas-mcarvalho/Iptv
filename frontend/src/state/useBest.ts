import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type LiveDetail, type LiveVariant } from '../api'

/** Identifica esta aba: ao trocar de canal, o servidor para de testar o anterior. */
const SCREEN = Math.random().toString(36).slice(2)
/** Tocando firme por esse tempo, as opções que falharam ganham outra chance. */
const STEADY = 60_000

type State = { key: string; id?: string; searching: boolean; error?: string; note?: string; manual?: boolean }

/**
 * De qual lista abrir o canal. Com mais de uma opção, o servidor testa todas e diz a melhor; se ela cair, procura outra.
 * `key` muda a cada canal. Enquanto procura, `option` fica vazia e o player não abre nada: nunca há duas telas na mesma conta.
 */
export function useBest(source: number | null, detail: LiveDetail | null) {
  const main = detail?.channel.main
  const key = `${source}|${main}`
  const options = detail?.variants ?? []
  const [st, setSt] = useState<State>({ key: '', searching: false })
  const skip = useRef<string[]>([])
  const call = useRef<AbortController>()
  const startedAt = useRef(0)

  const search = useCallback((bad?: string, note?: string) => {
    call.current?.abort()
    const ctl = new AbortController()
    call.current = ctl
    setSt({ key, searching: true, note })
    api<{ id?: string | null }>(`/iptv/${source}/live/${main}/best`, { method: 'POST', json: { skip: skip.current, bad, screen: SCREEN }, signal: ctl.signal })
      .then((r) => { if (!ctl.signal.aborted) setSt(r.id ? { key, id: r.id, searching: false } : { key, searching: false, error: 'Nenhuma das listas conseguiu abrir este canal agora.' }) })
      .catch((e) => { if (!ctl.signal.aborted) setSt({ key, searching: false, error: (e as Error).message }) })
  }, [source, main, key])

  useEffect(() => {
    skip.current = []
    startedAt.current = 0
    if (!detail) return
    if (detail.variants.length < 2) { setSt({ key, id: detail.variants[0]?.id, searching: false }); return }
    // trocas seguidas de canal: só o que ficou na tela é testado
    const t = window.setTimeout(() => search(), 200)
    return () => { window.clearTimeout(t); call.current?.abort() }
  }, [key, !detail]) // eslint-disable-line react-hooks/exhaustive-deps

  const now = st.key === key ? st : undefined
  const option: LiveVariant | undefined = options.find((o) => o.id === now?.id)
  const lists = new Set(options.map((o) => o.list)).size

  /** O player não conseguiu tocar, ou o canal caiu. Devolve `false` se não há outra opção. */
  const failed = (): boolean => {
    if (!option || options.length < 2) return false
    if (startedAt.current && Date.now() - startedAt.current > STEADY) skip.current = []
    const played = startedAt.current > 0
    startedAt.current = 0
    skip.current = [...skip.current, option.id]
    search(option.id, played ? (lists > 1 ? `A lista ${option.list} caiu. Procurando outra…` : 'O sinal caiu. Procurando outra versão…') : undefined)
    return true
  }

  return {
    option, options, lists, failed,
    searching: !detail || !now || now.searching,
    note: now?.note ?? 'Procurando o melhor sinal…',
    error: now?.error,
    manual: !!now?.manual,
    /** Começou a tocar. */
    started: () => { if (!startedAt.current) startedAt.current = Date.now() },
    /** Escolhida à mão: abre sem testar. Se cair, a troca automática continua valendo. */
    pick: (id: string) => { call.current?.abort(); skip.current = []; startedAt.current = 0; setSt({ key, id, searching: false, manual: true }) },
    auto: () => { skip.current = []; startedAt.current = 0; search() },
  }
}
export type BestList = ReturnType<typeof useBest>
