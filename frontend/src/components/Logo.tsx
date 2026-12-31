import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { MonitorPlay } from 'lucide-react'

/** A logo do app (a TV com play), no vermelho do ícone do StreamHub. Não segue a cor de destaque. */
export function Mark({ className = 'h-9 w-9', icon = 20 }: { className?: string; icon?: number }) {
  return <span className={`grid shrink-0 place-items-center rounded-[28%] bg-[#e50914] text-white ${className}`} aria-hidden><MonitorPlay size={icon} /></span>
}

export function Logo({ big }: { big?: boolean }) {
  return (
    <span className={`flex items-center whitespace-nowrap font-display font-bold tracking-tight ${big ? 'gap-4 text-3xl' : 'gap-2.5 text-xl'}`}>
      <Mark className={big ? 'h-14 w-14' : 'h-9 w-9'} icon={big ? 30 : 20} /><span>StreamHub <span className="text-[#e50914]">IPTV</span></span>
    </span>
  )
}

/** Abertura curta, uma vez por sessão. */
export function Splash() {
  const [on, setOn] = useState(() => {
    try {
      if (sessionStorage.getItem('streamhub.splash') || matchMedia('(prefers-reduced-motion: reduce)').matches) return false
      sessionStorage.setItem('streamhub.splash', '1')
      return true
    } catch { return false }
  })
  useEffect(() => { if (!on) return; const t = setTimeout(() => setOn(false), 1100); return () => clearTimeout(t) }, [on])
  return (
    <AnimatePresence>
      {on && (
        <motion.div className="fixed inset-0 z-[200] flex flex-col items-center justify-center gap-5 bg-canvas" exit={{ opacity: 0 }} transition={{ duration: 0.3 }} aria-hidden>
          <motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', damping: 14, stiffness: 190 }}><Mark className="h-24 w-24" icon={52} /></motion.span>
          <motion.span className="font-display text-3xl font-bold tracking-tight" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.22, duration: 0.35 }}>StreamHub <span className="text-[#e50914]">IPTV</span></motion.span>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
