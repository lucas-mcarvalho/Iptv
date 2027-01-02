import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import { api, type Channel, type ChannelSource, type IptvEpisode, type IptvItem, type IptvResume, type IptvShow, type LiveChannel, type Programme } from '../api'
import AddList from '../components/AddList'
import Details from '../components/Details'
import VodPlayer, { type Playing } from '../components/VodPlayer'
import { useToast } from '../components/Toast'
import { useAsync } from '../hooks'
import { store } from '../lib'
import { reminderKey, useReminders, type Reminder } from './reminders'

const SOURCE_KEY = 'streamhub.iptv.source'
/** Favoritos antigos, guardados só no navegador: são levados para o servidor na primeira visita. */
const FAV_KEY = 'streamhub.iptv.favs'

export const itemKey = (it: { type: string; id: string }) => `${it.type}|${it.id}`
const saveBody = (it: IptvItem) => ({ type: it.type, id: it.id, name: it.name, poster: it.poster, group: it.group, year: it.year })
export const liveItem = (c: LiveChannel): IptvItem => ({ id: c.main, type: 'LIVE', name: c.fullName, poster: c.logo, group: c.group, hls: c.hls, direct: c.direct, playUrl: c.playUrl })
const asChannel = (it: { id: string; name: string; poster?: string; group: string; hls: boolean; direct: boolean; playUrl?: string }): Channel =>
  ({ id: Number(it.id) || 0, name: it.name, logo: it.poster, group: it.group, genres: [], hls: it.hls, direct: it.direct, playUrl: it.playUrl ?? '' })

/** Salvos e "continuar assistindo" da lista atual (canais salvos valem em todas). Ficam no servidor, então valem em qualquer aparelho. */
function useLibrary(source: number | null) {
  const toast = useToast()
  const [saved, setSaved] = useState<IptvItem[]>([])
  const [resume, setResume] = useState<IptvResume[]>([])
  const loadSaved = useCallback(() => { if (source != null) api<IptvItem[]>(`/iptv/${source}/saved`).then(setSaved).catch(() => {}) }, [source])
  const loadResume = useCallback(() => { if (source != null) api<IptvResume[]>(`/iptv/${source}/resume`).then(setResume).catch(() => {}) }, [source])
  useEffect(() => { setSaved([]); setResume([]); loadSaved(); loadResume() }, [loadSaved, loadResume])

  useEffect(() => {
    if (source == null) return
    let old: (IptvItem & { source: number })[]
    try { old = JSON.parse(store.get(FAV_KEY) ?? '[]') } catch { return }
    const mine = old.filter((f) => f.source === source)
    if (!mine.length) return
    Promise.all(mine.map((f) => api(`/iptv/${source}/saved`, { method: 'PUT', json: saveBody(f) })))
      .then(() => { store.set(FAV_KEY, JSON.stringify(old.filter((f) => f.source !== source))); loadSaved() })
      .catch(() => {})
  }, [source, loadSaved])

  const has = (it: { type: string; id: string }) => saved.some((x) => itemKey(x) === itemKey(it))
  const toggle = (it: IptvItem) => {
    if (source == null) return
    const on = has(it)
    setSaved((prev) => (on ? prev.filter((x) => itemKey(x) !== itemKey(it)) : [it, ...prev]))
    const req = on ? api(`/iptv/${source}/saved?type=${it.type}&id=${encodeURIComponent(it.id)}`, { method: 'DELETE' })
      : api(`/iptv/${source}/saved`, { method: 'PUT', json: saveBody(it) })
    req.then(() => toast(on ? 'Removido dos favoritos' : 'Adicionado aos favoritos')).catch((e) => { toast((e as Error).message, 'err'); loadSaved() })
  }
  const resumeOf = (it: { type: string; id: string }) => resume.find((r) => itemKey(r.item) === itemKey(it))
  const forget = (r: IptvResume) => {
    if (source == null) return
    setResume((prev) => prev.filter((x) => x !== r))
    api(`/iptv/${source}/resume?type=${r.item.type}&id=${encodeURIComponent(r.item.id)}`, { method: 'DELETE' })
      .catch((e) => { toast((e as Error).message, 'err'); loadResume() })
  }
  return { saved, resume, has, toggle, resumeOf, forget, loadResume }
}
export type Library = ReturnType<typeof useLibrary>

function useSources() {
  const { data, loading, error, reload } = useAsync(() => api<ChannelSource[]>('/channels/sources?section=IPTV'), [])
  const [picked, setPicked] = useState<number | null>(() => Number(store.get(SOURCE_KEY)) || null)
  const all = data ?? []
  const lists = all.filter((s) => s.kind !== 'EPG')
  const on = lists.filter((s) => s.enabled)
  const current = on.find((s) => s.id === picked) ?? on[0] ?? null
  const pick = (id: number | null) => { setPicked(id); if (id != null) store.set(SOURCE_KEY, String(id)) }
  return { lists, guides: all.filter((s) => s.kind === 'EPG'), loading, error, reload, current, pick }
}

function useValue() {
  const toast = useToast()
  const go = useNavigate()
  const src = useSources()
  const source = src.current?.id ?? null
  const lib = useLibrary(source)
  const [details, setDetails] = useState<IptvItem | null>(null)
  const [playing, setPlaying] = useState<Playing | null>(null)
  const [adding, setAdding] = useState(false)
  // o que cada endereço do player está tocando (filme, ou série e episódio), para guardar onde parou
  const watching = useRef(new Map<string, { source: number; item: IptvItem; ep?: IptvEpisode }>())

  const onDue = useCallback((_r: Reminder, text: string) => toast(text), [toast])
  const reminders = useReminders(onDue)
  const remind = (c: LiveChannel, p: Programme, early: boolean) => {
    if (source == null) return
    const key = reminderKey(source, c, p)
    if (reminders.has(key)) { reminders.remove(key); toast('Lembrete removido'); return }
    reminders.add({ key, source, channelId: c.id, channel: c.name, number: c.number, genre: c.genre, title: p.title, start: p.start, stop: p.stop, early })
    toast(early ? 'Lembrete criado: aviso 5 minutos antes' : 'Lembrete criado: aviso no início')
  }

  /** `genre`: a lista ao lado do player mostra os canais desse gênero. */
  const watch = (id: string, genre?: string) => go(`/watch/${id}${genre ? `?genre=${encodeURIComponent(genre)}` : ''}`)
  /** Filmes e séries abrem os detalhes; canais vão para o player. */
  const open = (it: IptvItem) => {
    if (it.type !== 'LIVE') setDetails(it)
    else if (it.playUrl) watch(it.id)
    else toast('Este canal não está mais na lista.', 'err')
  }
  const playMovie = (it: IptvItem) => {
    if (!it.playUrl || source == null) { toast('Este item não está mais na lista.', 'err'); return }
    const channel = asChannel(it)
    watching.current.set(channel.playUrl, { source, item: it })
    setPlaying({ title: it.name, sub: [it.year, it.group].filter(Boolean).join(', '), channel, item: it, startAt: lib.resumeOf(it)?.position })
  }
  const playEpisode = (show: IptvShow, ep: IptvEpisode, startAt?: number) => {
    if (source == null) return
    const list = show.episodes.map((e) => asChannel({ ...e, name: e.title, group: show.name }))
    const index = Math.max(0, show.episodes.findIndex((e) => e.id === ep.id))
    const item: IptvItem = { id: show.id, type: 'SERIES', name: show.name, poster: show.poster, group: show.group, hls: false, direct: false }
    show.episodes.forEach((e, n) => watching.current.set(list[n].playUrl, { source, item, ep: e }))
    setPlaying({ title: ep.title, sub: `${show.name}, T${ep.season} E${ep.episode}`, channel: list[index], list, index, startAt, item })
  }
  const step = (d: number) => setPlaying((p) => {
    if (!p?.list?.length) return p
    const index = ((p.index ?? 0) + d + p.list.length) % p.list.length
    const c = p.list[index], w = watching.current.get(c.playUrl)
    return { ...p, index, channel: c, title: c.name, startAt: undefined, sub: w?.ep ? `${w.item.name}, T${w.ep.season} E${w.ep.episode}` : p.sub }
  })
  const resumeFrom = (r: IptvResume) => {
    if (r.item.type !== 'SERIES') { playMovie(r.item); return }
    if (!r.episode || source == null) { setDetails(r.item); return }
    const ep = r.episode
    api<IptvShow>(`/iptv/${source}/series?key=${encodeURIComponent(r.item.id)}`)
      .then((show) => playEpisode(show, show.episodes.find((e) => e.id === ep.id) ?? ep, r.position))
      .catch((e) => toast((e as Error).message, 'err'))
  }
  const report = (ch: Channel, position: number, duration: number) => {
    const w = watching.current.get(ch.playUrl)
    if (!w) return
    const { item, ep } = w
    api(`/iptv/${w.source}/resume`, { method: 'PUT', json: { ...saveBody(item), episodeId: ep?.id, season: ep?.season, episode: ep?.episode, episodeTitle: ep?.title, position, duration } })
      .then(lib.loadResume).catch(() => {})
  }
  return { src, source, lib, reminders, remind, watch, open, playMovie, playEpisode, step, resumeFrom, report, details, setDetails, playing, setPlaying, adding, setAdding }
}

type Value = ReturnType<typeof useValue>
const Ctx = createContext<Value | null>(null)
export const useIptv = () => useContext(Ctx)!

export function IptvProvider({ children }: { children: ReactNode }) {
  const v = useValue()
  return (
    <Ctx.Provider value={v}>
      {children}
      <AnimatePresence>{v.details && v.source != null && <Details key={itemKey(v.details)} source={v.source} item={v.details} onClose={() => v.setDetails(null)} />}</AnimatePresence>
      <AnimatePresence>
        {v.playing && <VodPlayer p={v.playing} onClose={() => v.setPlaying(null)} onStep={v.step} onProgress={v.report} fav={v.lib.has(v.playing.item)} onFav={() => v.lib.toggle(v.playing!.item)} />}
      </AnimatePresence>
      {v.adding && <AddList onClose={() => v.setAdding(false)} onDone={(s) => { v.setAdding(false); if (s.kind !== 'EPG') v.src.pick(s.id); v.src.reload() }} />}
    </Ctx.Provider>
  )
}
