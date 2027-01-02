import { useEffect, useState } from 'react'
import type { Channel, LiveChannel, Programme } from './api'

export const store = {
  get: (k: string) => { try { return localStorage.getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* sem armazenamento */ } },
}

// ---------- gêneros: cada um tem uma ilustração ----------

type Genre = { label: string; scene: string }
const GENRES: Record<string, Genre> = {
  Esportes: { label: 'Esportes', scene: 'esportes' },
  Notícias: { label: 'Notícias', scene: 'noticias' },
  Desenho: { label: 'Infantil', scene: 'infantil' },
  Filmes: { label: 'Filmes', scene: 'filmes' },
  Séries: { label: 'Séries', scene: 'series' },
  Culinária: { label: 'Culinária', scene: 'culinaria' },
  Documentários: { label: 'Documentários', scene: 'documentarios' },
  Música: { label: 'Música', scene: 'musica' },
  Entretenimento: { label: 'Entretenimento', scene: 'musica' },
  Religioso: { label: 'Religioso', scene: 'documentarios' },
  Educação: { label: 'Educação', scene: 'variedades' },
  Compras: { label: 'Compras', scene: 'variedades' },
  Outros: { label: 'Variedades', scene: 'variedades' },
}
export const look = (genre?: string): Genre & { art: string } => {
  const g = GENRES[genre ?? ''] ?? GENRES.Outros
  return { ...g, art: `/scenes/${g.scene}.svg` }
}

// ---------- horários ----------

export const hm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
export const nowOf = (c: { programmes: Programme[] }, now: number) => c.programmes.find((p) => p.start <= now && p.stop > now)
export const pct = (p: Programme, now: number) => Math.min(100, Math.max(0, ((now - p.start) / (p.stop - p.start)) * 100))
export const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }
/** "hoje", "amanhã" ou "sex 2". */
export const dayLabel = (t: number) => {
  const d = Math.round((dayStart(t) - dayStart(Date.now())) / 86_400_000)
  return d === 0 ? 'hoje' : d === 1 ? 'amanhã' : new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric' }).replace('.,', '').replace(',', '')
}

/** Hora atual, renovada a cada 20 s (barras de progresso e linha do "agora"). */
export function useNow(every = 20_000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t) }, [every])
  return now
}

export const liveAsChannel = (c: Pick<LiveChannel, 'id' | 'name' | 'logo' | 'group' | 'hls' | 'direct' | 'playUrl'>): Channel =>
  ({ id: Number(c.id) || 0, name: c.name, logo: c.logo, group: c.group, genres: [], hls: c.hls, direct: c.direct, playUrl: c.playUrl })

/** "Full HD, Minha lista"; com uma lista só, basta a qualidade. */
export const optionLabel = (o: { label: string; list: string }, lists: number) => (lists > 1 ? `${o.list}, ${o.label}` : o.label)

/** Um canal de cada gênero por vez, para uma fileira variada (as listas vêm agrupadas). */
export function mixed(list: LiveChannel[], max: number) {
  const by = new Map<string, LiveChannel[]>()
  for (const c of list) by.set(c.genre, [...(by.get(c.genre) ?? []), c])
  const rows = [...by.values()], out: LiveChannel[] = [], seen = new Set<string>()
  for (let i = 0; out.length < max && rows.some((r) => i < r.length); i++) for (const r of rows) {
    const c = r[i]
    // afiliadas passam o mesmo programa: um só na fileira
    const key = c?.programmes[0] ? c.programmes[0].title + c.programmes[0].start : c?.name
    if (c && out.length < max && !seen.has(key)) { seen.add(key); out.push(c) }
  }
  return out
}

/** Setas do teclado ou do controle remoto movem o foco para o elemento mais próximo naquela direção. */
export function useArrowFocus() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !e.key.startsWith('Arrow')) return
      const el = document.activeElement as HTMLElement | null
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[data-own-keys]'))) return
      const scope = Array.from(document.querySelectorAll<HTMLElement>('[data-focus-scope]')).pop() ?? document.body
      const all = Array.from(scope.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input,[tabindex="0"]')).filter((x) => x.offsetParent !== null)
      if (!el || el === document.body || !scope.contains(el)) return // sem foco, as setas rolam a página
      const a = el.getBoundingClientRect()
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [0, 0]
      let best: HTMLElement | undefined, score = Infinity
      for (const x of all) {
        if (x === el) continue
        const b = x.getBoundingClientRect()
        const main = dx ? (dx > 0 ? b.left - a.left : a.right - b.right) : dy > 0 ? b.top - a.top : a.bottom - b.bottom
        if (main < 4) continue
        const gap = dx ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right)
        if (dx && gap > 0) continue // para os lados, só na mesma linha
        const off = dx ? 0 : Math.abs(b.left - a.left) * 0.3
        const s = main + gap * 2 + off
        if (s < score) { score = s; best = x }
      }
      if (!best) return
      e.preventDefault()
      best.focus({ preventScroll: true })
      best.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
}
