import { useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Film, Heart, Home, ListVideo, LogOut, type LucideIcon, MonitorPlay, Radio, Settings as SettingsIcon } from 'lucide-react'
import { api, ApiError, auth } from './api'
import Settings from './components/Settings'
import { ToastProvider } from './components/Toast'
import { btn, input } from './components/ui'
import Iptv from './pages/Iptv'

function Login({ onDone }: { onDone: () => void }) {
  const [user, setUser] = useState('admin')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    auth.set(user, pass)
    try { await api('/channels/sources?section=IPTV'); onDone() } catch (e) {
      auth.clear()
      setErr(e instanceof ApiError && e.status === 401 ? 'Usuário ou senha inválidos'
        : 'Servidor indisponível. Se ele acabou de iniciar, aguarde alguns segundos e tente de novo.')
    }
  }
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <motion.form onSubmit={submit} initial={{ opacity: 0, y: 30, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', damping: 20 }}
        className="glass w-full max-w-sm space-y-4 rounded-3xl p-8 shadow-2xl">
        <div className="mb-2 flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-accent-500 to-glow shadow-lg shadow-accent-600/40"><MonitorPlay size={22} /></span>
          <h1 className="text-3xl font-extrabold tracking-tight">StreamHub <span className="text-accent-500">IPTV</span></h1>
        </div>
        <input className={input} value={user} onChange={(e) => setUser(e.target.value)} placeholder="Usuário" />
        <input className={input} type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Senha" autoFocus />
        {err && <motion.p initial={{ x: -8 }} animate={{ x: [-8, 8, -4, 0] }} className="text-sm text-red-400">{err}</motion.p>}
        <button className={btn + ' w-full py-2.5'}>Entrar</button>
      </motion.form>
    </div>
  )
}

const NAV: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'Início', icon: Home },
  { to: '/movies', label: 'Filmes', icon: Film },
  { to: '/series', label: 'Séries', icon: ListVideo },
  { to: '/live', label: 'Ao vivo', icon: Radio },
  { to: '/saved', label: 'Salvos', icon: Heart },
]

function Layout({ onLogout }: { onLogout: () => void }) {
  const loc = useLocation()
  const go = useNavigate()
  const [scrolled, setScrolled] = useState(false)
  const [settings, setSettings] = useState(false)
  useEffect(() => {
    const f = () => setScrolled(window.scrollY > 60)
    f()
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])
  const home = loc.pathname === '/'
  return (
    <div className="min-h-screen">
      <header className="fixed inset-x-0 top-0 z-40 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-3 md:px-8">
        <div className="flex items-center">
          <button onClick={() => go('/')} title="Início" className="flex items-center gap-2">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-accent-500 text-white shadow-lg shadow-accent-500/30 transition hover:scale-105"><MonitorPlay size={18} /></span>
            <span className="hidden text-lg font-extrabold tracking-tight lg:inline">StreamHub <span className="text-accent-400">IPTV</span></span>
          </button>
        </div>
        <nav className="flex items-center gap-0.5 rounded-2xl border border-white/10 bg-black/50 px-1.5 py-1.5 shadow-xl backdrop-blur-xl">
          {NAV.map((n) => {
            const active = loc.pathname === n.to
            return (
              <Link key={n.to} to={n.to} className="relative rounded-xl px-2.5 py-2 text-sm font-semibold md:px-3.5">
                <span className={`relative z-10 flex items-center gap-2 transition ${active ? 'text-white' : 'text-zinc-400 hover:text-white'}`}><n.icon size={16} /><span className="hidden md:inline">{n.label}</span></span>
                {active && <motion.span layoutId="nav-underline" className="absolute inset-x-2 -bottom-0.5 h-0.5 rounded-full bg-accent-500" />}
              </Link>
            )
          })}
        </nav>
        <div className="flex items-center justify-end gap-2">
          <button onClick={() => setSettings(true)} title="Configurações" className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-black/40 text-zinc-300 backdrop-blur transition hover:border-accent-500 hover:text-accent-400"><SettingsIcon size={16} /></button>
          <button onClick={() => { auth.clear(); onLogout() }} title="Sair" className="grid h-9 w-9 place-items-center rounded-full border border-white/10 bg-black/40 text-zinc-300 backdrop-blur transition hover:border-accent-500 hover:text-accent-400"><LogOut size={16} /></button>
        </div>
        <div className={`pointer-events-none absolute inset-x-0 top-0 -z-10 h-24 bg-gradient-to-b from-canvas via-canvas/80 to-transparent transition-opacity duration-300 ${!home || scrolled ? 'opacity-100' : 'opacity-0'}`} />
      </header>
      <main className={home ? '' : 'mx-auto max-w-[1500px] px-4 pb-12 pt-24 md:px-8'}>
        <motion.div key={loc.pathname} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: 'easeOut' }}>
          <Outlet />
        </motion.div>
      </main>
      {settings && <Settings onClose={() => setSettings(false)} />}
      <footer className="border-t border-line/70 px-5 py-4 text-xs text-zinc-500 md:px-10">Use apenas listas IPTV que você tem direito de assistir.</footer>
    </div>
  )
}

export default function App() {
  const [logged, setLogged] = useState(!!auth.get())
  useEffect(() => {
    const h = () => setLogged(false)
    window.addEventListener('streamhub:logout', h)
    return () => window.removeEventListener('streamhub:logout', h)
  }, [])
  if (!logged) return <ToastProvider><Login onDone={() => setLogged(true)} /></ToastProvider>
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout onLogout={() => setLogged(false)} />}>
            <Route index element={<Iptv view="home" />} />
            <Route path="movies" element={<Iptv view="MOVIE" />} />
            <Route path="series" element={<Iptv view="SERIES" />} />
            <Route path="live" element={<Iptv view="LIVE" />} />
            <Route path="saved" element={<Iptv view="saved" />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}
