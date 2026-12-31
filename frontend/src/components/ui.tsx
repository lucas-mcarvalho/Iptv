import { useEffect, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { AlertTriangle, Loader2, X } from 'lucide-react'

const base = 'inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45'
export const btn = `${base} bg-accent px-5 py-2.5 text-onaccent hover:brightness-110`
export const btnGhost = `${base} bg-surface2 px-4 py-2.5 text-fg hover:bg-line`
export const iconBtn = `${base} h-11 w-11 shrink-0 bg-surface2 text-fg hover:bg-line`
export const input =
  'w-full rounded-xl border border-transparent bg-surface2/70 px-3.5 py-2.5 text-sm text-fg outline-none transition placeholder:text-muted focus:border-accent focus-visible:outline-none'

/** Filtro ou aba. */
export function Pill({ active, count, children, onClick }: { active?: boolean; count?: number; children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${active ? 'bg-accent text-onaccent' : 'bg-surface text-fg hover:bg-surface2'}`}>
      {children}
      {count != null && <span className={active ? 'opacity-70' : 'text-muted'}>{count.toLocaleString('pt-BR')}</span>}
    </button>
  )
}

export function Pills({ children }: { children: ReactNode }) {
  return <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:-mx-1 md:px-1">{children}</div>
}

/** Painel: gaveta à direita no computador, folha que sobe no celular. */
export function Sheet({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  const wide = matchMedia('(min-width: 768px)').matches
  const hidden = wide ? { x: '100%' } : { y: '100%' }
  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal aria-label={label} data-focus-scope>
      <motion.div className="absolute inset-0 bg-nav/75" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div initial={hidden} animate={{ x: 0, y: 0 }} exit={hidden} transition={{ type: 'spring', damping: 32, stiffness: 320 }}
        className="absolute inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-surface pb-[env(safe-area-inset-bottom)] md:inset-y-0 md:left-auto md:max-h-none md:w-[400px] md:rounded-none">
        <span className="absolute left-1/2 top-2 z-10 h-1 w-10 -translate-x-1/2 rounded-full bg-fg/50 md:hidden" />
        <button onClick={onClose} aria-label="Fechar" autoFocus className="absolute right-4 top-4 z-10 grid h-10 w-10 place-items-center rounded-full bg-nav/80 transition hover:bg-nav"><X size={18} /></button>
        {children}
      </motion.div>
    </div>
  )
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <motion.div className="fixed inset-0 z-[70] flex items-end justify-center bg-nav/80 sm:items-center sm:p-4" role="dialog" aria-modal aria-label={title} data-focus-scope
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={onClose}>
      <motion.div className="max-h-[92dvh] w-full overflow-auto rounded-t-3xl bg-surface p-6 sm:max-w-lg sm:rounded-3xl"
        initial={{ y: 40 }} animate={{ y: 0 }} transition={{ type: 'spring', damping: 28, stiffness: 320 }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="font-display text-2xl font-bold tracking-tight">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-nav/60 transition hover:bg-nav"><X size={17} /></button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  )
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between gap-4 rounded-xl bg-surface2/70 px-4 py-3.5 text-left text-sm font-semibold">
      {label}
      <span className={`flex h-6 w-11 shrink-0 rounded-full p-0.5 transition ${on ? 'justify-end bg-accent' : 'bg-nav'}`}><motion.span layout className="h-5 w-5 rounded-full bg-fg" /></span>
    </button>
  )
}

export function Notice({ text }: { text: string }) {
  return <div role="alert" className="flex items-start gap-3 rounded-xl bg-surface px-4 py-3 text-sm"><AlertTriangle size={18} className="mt-0.5 shrink-0 text-accent-text" />{text}</div>
}

export function Spinner({ text = 'Carregando…' }: { text?: string }) {
  return <div className="flex items-center gap-2 py-6 text-sm text-muted"><Loader2 size={16} className="animate-spin" />{text}</div>
}

export function Skeleton({ className }: { className: string }) {
  return <div className={`relative overflow-hidden rounded-2xl bg-surface ${className}`}><div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-fg/5 to-transparent" /></div>
}

export function PageTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="font-display text-3xl font-bold tracking-tight md:text-4xl">{children}</h1>
      {sub && <p className="mt-1 text-sm text-muted">{sub}</p>}
    </div>
  )
}

export function Empty({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h2 className="font-display text-2xl font-bold tracking-tight">{title}</h2>
      <p className="mt-2 text-sm text-muted">{text}</p>
      {children && <div className="mt-6 flex justify-center">{children}</div>}
    </div>
  )
}
