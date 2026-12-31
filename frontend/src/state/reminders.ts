import { useCallback, useEffect, useState } from 'react'
import type { LiveChannel, Programme } from '../api'
import { hm, store } from '../lib'

/** Lembrete de um programa. Fica neste navegador e avisa enquanto o app estiver aberto. */
export type Reminder = { key: string; source: number; channelId: string; channel: string; number: number; genre: string; title: string; start: number; stop: number; early: boolean; done?: boolean }

const KEY = 'streamhub.iptv.reminders'
const read = (): Reminder[] => { try { return JSON.parse(store.get(KEY) ?? '[]').filter((r: Reminder) => r.stop > Date.now()) } catch { return [] } }
export const reminderKey = (source: number, c: LiveChannel, p: Programme) => `${source}|${c.number}|${p.start}`

export function useReminders(onDue: (r: Reminder, text: string) => void) {
  const [list, setList] = useState(read)
  const save = useCallback((f: (l: Reminder[]) => Reminder[]) => setList((l) => { const n = f(l); store.set(KEY, JSON.stringify(n)); return n }), [])

  useEffect(() => {
    const check = () => {
      const now = Date.now()
      const due = list.filter((r) => !r.done && now >= r.start - (r.early ? 5 * 60_000 : 0) && now < r.stop)
      if (!due.length) return
      save((l) => l.map((r) => (due.some((d) => d.key === r.key) ? { ...r, done: true } : r)))
      due.forEach((r) => {
        const text = now >= r.start ? `${r.title} começou em ${r.channel}` : `${r.title} começa às ${hm(r.start)} em ${r.channel}`
        onDue(r, text)
        try { if ('Notification' in window && Notification.permission === 'granted') new Notification('StreamHub IPTV', { body: text, icon: '/icon.svg', tag: r.key }) } catch { /* sem suporte */ }
      })
    }
    check()
    const t = setInterval(check, 15_000)
    return () => clearInterval(t)
  }, [list, save, onDue])

  const add = (r: Reminder) => {
    try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}) } catch { /* sem suporte */ }
    save((l) => [...l.filter((x) => x.key !== r.key), r].sort((a, b) => a.start - b.start))
  }
  const remove = (key: string) => save((l) => l.filter((x) => x.key !== key))
  return { list, add, remove, has: (key: string) => list.some((r) => r.key === key) }
}
