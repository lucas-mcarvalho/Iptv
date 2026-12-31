import { useSyncExternalStore } from 'react'
import { store } from './lib'

/**
 * Personalização, igual à dos apps do StreamHub: tema de fundo e cor de destaque. Tudo vira variáveis CSS (cores em
 * "R G B"), então trocar repinta a tela na hora. A escolha fica neste navegador.
 */
type RGB = [number, number, number]
type Palette = { base: RGB; nav: RGB; surface: RGB; surface2: RGB; line: RGB; fg: RGB; muted: RGB; dark: boolean }
export type ThemeId = 'dark' | 'black' | 'amoled' | 'light' | 'system'

const PALETTES: Record<Exclude<ThemeId, 'system'>, Palette> = {
  dark: { base: [8, 17, 24], nav: [4, 10, 15], surface: [15, 30, 40], surface2: [26, 45, 57], line: [51, 74, 86], fg: [242, 249, 248], muted: [165, 186, 194], dark: true },
  black: { base: [9, 10, 13], nav: [4, 4, 6], surface: [25, 25, 29], surface2: [48, 48, 54], line: [65, 66, 73], fg: [255, 255, 255], muted: [207, 208, 212], dark: true },
  amoled: { base: [0, 0, 0], nav: [0, 0, 0], surface: [14, 14, 16], surface2: [26, 26, 30], line: [44, 44, 50], fg: [244, 244, 246], muted: [168, 168, 178], dark: true },
  light: { base: [246, 246, 249], nav: [255, 255, 255], surface: [255, 255, 255], surface2: [228, 229, 237], line: [202, 203, 214], fg: [22, 22, 28], muted: [81, 81, 96], dark: false },
}

export const THEMES: { id: ThemeId; name: string; hint: string; bg: string }[] = [
  { id: 'dark', name: 'Escuro', hint: 'Azul escuro do StreamHub', bg: 'rgb(8 17 24)' },
  { id: 'black', name: 'Preto', hint: 'Preto suave com painéis em grafite', bg: 'rgb(9 10 13)' },
  { id: 'amoled', name: 'Preto (AMOLED)', hint: 'Fundo totalmente preto', bg: '#000' },
  { id: 'light', name: 'Claro', hint: 'Fundo branco, bom de dia', bg: 'rgb(246 246 249)' },
  { id: 'system', name: 'Automático', hint: 'Acompanha o tema do aparelho', bg: 'linear-gradient(90deg, rgb(246 246 249) 50%, rgb(8 17 24) 50%)' },
]

export const ACCENTS: { id: string; name: string; rgb: RGB }[] = [
  { id: 'menta', name: 'Menta', rgb: [58, 225, 193] }, { id: 'ouro', name: 'Ouro', rgb: [255, 193, 76] },
  { id: 'vermelho', name: 'Vermelho', rgb: [229, 9, 20] }, { id: 'laranja', name: 'Laranja', rgb: [244, 117, 33] },
  { id: 'amarelo', name: 'Amarelo', rgb: [234, 179, 8] }, { id: 'verde', name: 'Verde', rgb: [22, 163, 74] },
  { id: 'ciano', name: 'Ciano', rgb: [6, 182, 212] }, { id: 'azul', name: 'Azul', rgb: [37, 99, 235] },
  { id: 'roxo', name: 'Roxo', rgb: [139, 72, 230] }, { id: 'rosa', name: 'Rosa', rgb: [236, 72, 153] },
]

export type Look = { theme: ThemeId; accent: string }
const KEY = 'streamhub.iptv.look'
let look: Look = { theme: 'dark', accent: 'menta' }
try { look = { ...look, ...JSON.parse(store.get(KEY) ?? '{}') } } catch { /* vale o padrão */ }
const listeners = new Set<() => void>()

const mix = (c: RGB, to: RGB, t: number): RGB => c.map((v, i) => Math.round(v + (to[i] - v) * t)) as RGB
/** Texto sobre a cor de destaque: preto nas cores claras, branco nas outras. */
const on = (c: RGB): RGB => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 150 ? [17, 17, 17] : [255, 255, 255])

export function applyLook() {
  const mode = look.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : look.theme
  const p = PALETTES[mode] ?? PALETTES.dark
  const a = (ACCENTS.find((x) => x.id === look.accent) ?? ACCENTS[0]).rgb
  const root = document.documentElement.style
  const set = (k: string, c: RGB) => root.setProperty(k, c.join(' '))
  set('--canvas', p.base); set('--nav', p.nav); set('--surface', p.surface); set('--surface2', p.surface2); set('--line', p.line); set('--fg', p.fg); set('--muted', p.muted)
  set('--accent', a); set('--on-accent', on(a))
  // texto em destaque: mais claro no escuro e mais escuro no branco, para ter contraste
  set('--accent-text', p.dark ? mix(a, [255, 255, 255], 0.25) : mix(a, [0, 0, 0], 0.42))
  root.colorScheme = p.dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', `rgb(${p.nav.join(' ')})`)
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (look.theme === 'system') applyLook() })
applyLook()

export function setLook(v: Partial<Look>) {
  look = { ...look, ...v }
  store.set(KEY, JSON.stringify(look))
  applyLook()
  listeners.forEach((f) => f())
}
export const useLook = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => look)
