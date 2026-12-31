import { useEffect } from 'react'
import { motion } from 'framer-motion'
import { X } from 'lucide-react'
import type { Channel, IptvItem } from '../api'
import LivePlayer from './LivePlayer'

/** Filme ou episódio tocando. `startAt`: segundo em que o vídeo começa (continuar de onde parou). */
export type Playing = { title: string; sub?: string; channel: Channel; item: IptvItem; list?: Channel[]; index?: number; startAt?: number }

export default function VodPlayer({ p, onClose, onStep, fav, onFav, onProgress }: {
  p: Playing; onClose: () => void; onStep: (d: number) => void; fav: boolean; onFav: () => void
  onProgress: (channel: Channel, position: number, duration: number) => void
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose() }
    window.addEventListener('keydown', h)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = '' }
  }, [onClose])
  const many = (p.list?.length ?? 0) > 1
  return (
    <motion.div className="on-video fixed inset-0 z-[90] flex flex-col items-center justify-center bg-nav sm:p-6" data-focus-scope initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="w-full max-w-6xl">
        <div className="mb-4 flex items-start justify-between gap-4 px-4 sm:px-0">
          <div className="min-w-0">
            <h2 className="truncate font-display text-xl font-bold tracking-tight sm:text-3xl">{p.title}</h2>
            {p.sub && <p className="truncate text-sm text-muted">{p.sub}</p>}
          </div>
          <button onClick={onClose} aria-label="Fechar" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface2 transition hover:bg-line"><X size={20} /></button>
        </div>
        <LivePlayer channel={p.channel} favorite={fav} onFavorite={onFav} startAt={p.startAt} onProgress={onProgress}
          onPrev={many ? () => onStep(-1) : undefined} onNext={many ? () => onStep(1) : undefined} />
        <p className="mt-3 px-4 text-xs text-muted sm:px-0">Se o vídeo não abrir, o arquivo pode usar um formato que o navegador não toca (áudio AC3/DTS ou vídeo HEVC).</p>
      </div>
    </motion.div>
  )
}
