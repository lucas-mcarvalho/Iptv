import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { CalendarDays, Clapperboard, Heart, Home as HomeIcon, Search, Tv, User, type LucideIcon } from 'lucide-react'
import { api, ApiError, auth } from './api'
import { Logo, Splash } from './components/Logo'
import { ToastProvider } from './components/Toast'
import { btn, Empty, input, Notice, Spinner } from './components/ui'
import { useArrowFocus } from './lib'
import Browse from './pages/Browse'
import Channels from './pages/Channels'
import Guide from './pages/Guide'
import Home from './pages/Home'
import Profile from './pages/Profile'
import Saved from './pages/Saved'
import SearchPage from './pages/SearchPage'
import Watch from './pages/Watch'
import { IptvProvider, useIptv } from './state/Iptv'

function Login({ onDone }: { onDone: () => void }) {
  const [user, setUser] = useState('admin')
  const [pass, setPass] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    auth.set(user, pass)
    try { await api('/channels/sources?section=IPTV'); onDone() } catch (e) {
      auth.clear()
      setErr(e instanceof ApiError && e.status === 401 ? 'Usuário ou senha inválidos.' : 'Servidor indisponível. Se ele acabou de iniciar, aguarde alguns segundos e tente de novo.')
    } finally { setBusy(false) }
  }
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden lg:block">
        <img src="/scenes/noticias.svg" alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/50 to-canvas/20" /><div className="absolute inset-0 bg-gradient-to-r from-transparent to-canvas" />
        <h2 className="absolute bottom-0 p-14 font-display text-6xl font-bold leading-[1.02] tracking-tight xl:text-7xl">Seus canais<br />em um só lugar</h2>
      </div>
      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm">
          <Logo big />
          <label className="mt-10 block text-sm font-semibold">Usuário<input className={input + ' mt-1.5 py-3 font-normal'} value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" /></label>
          <label className="mt-4 block text-sm font-semibold">Senha<input className={input + ' mt-1.5 py-3 font-normal'} type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" autoFocus /></label>
          {err && <p role="alert" className="mt-4 text-sm font-semibold text-bad">{err}</p>}
          <button className={btn + ' mt-6 w-full py-3.5'} disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        </form>
      </div>
    </div>
  )
}

const TOP: [string, string][] = [['/', 'Início'], ['/guide', 'Guia'], ['/channels', 'Canais'], ['/movies', 'Filmes'], ['/series', 'Séries'], ['/saved', 'Favoritos']]
const BOTTOM: [string, string, LucideIcon][] = [['/', 'Início', HomeIcon], ['/guide', 'Guia', CalendarDays], ['/channels', 'Canais', Tv], ['/search', 'Buscar', Search], ['/profile', 'Perfil', User]]
/** No celular, o que não cabe na barra de baixo fica no topo do Início. */
const EXTRA: [string, string, LucideIcon][] = [['/channels', 'Canais', Tv], ['/movies', 'Filmes', Clapperboard], ['/series', 'Séries', Clapperboard], ['/saved', 'Favoritos', Heart]]

function Layout() {
  useArrowFocus()
  const loc = useLocation(), go = useNavigate()
  const { src, source, setAdding } = useIptv()
  const [q, setQ] = useState('')
  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])
  const home = loc.pathname === '/'
  const free = loc.pathname === '/profile'
  return (
    <div className="min-h-dvh pb-24 md:pb-10">
      <header className="fixed inset-x-0 top-0 z-50 hidden h-[4.5rem] bg-nav md:block">
        <div className="mx-auto flex h-full max-w-[1500px] items-center gap-6 px-8 lg:gap-8">
          <Link to="/" className="rounded-lg"><Logo /></Link>
          <nav className="flex h-full items-center gap-0.5" aria-label="Principal">
            {TOP.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `focus-inset relative flex h-full items-center rounded-lg px-2.5 text-sm font-semibold transition lg:px-3 ${isActive ? 'text-fg' : 'text-muted hover:text-fg'}`}>
                {({ isActive }) => <>{label}{isActive && <motion.span layoutId="nav" className="absolute inset-x-2.5 bottom-0 h-1 rounded-t bg-accent lg:inset-x-3" />}</>}
              </NavLink>
            ))}
          </nav>
          <form className="relative ml-auto hidden w-64 xl:block" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { go(`/search?q=${encodeURIComponent(q.trim())}`); setQ('') } }}>
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Canal, programa ou filme" aria-label="Buscar" className={input + ' pl-10'} />
          </form>
          <Link to="/search" aria-label="Buscar" className="ml-auto grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface2 xl:hidden"><Search size={17} /></Link>
          <Link to="/profile" aria-label="Perfil" title="Perfil" className={`-ml-3 grid h-10 w-10 shrink-0 place-items-center rounded-full transition lg:-ml-4 ${free ? 'bg-accent text-onaccent' : 'bg-surface2 hover:bg-line'}`}><User size={17} /></Link>
        </div>
      </header>
      {home && source != null && <nav aria-label="Catálogo" className="no-scrollbar absolute inset-x-0 top-0 z-30 flex gap-2 overflow-x-auto px-4 pt-[max(1rem,env(safe-area-inset-top))] md:hidden">
        {EXTRA.map(([to, label, Icon]) => <Link key={to} to={to} className="flex shrink-0 items-center gap-1.5 rounded-xl bg-nav/80 px-3 py-2 text-sm font-semibold"><Icon size={15} />{label}</Link>)}
      </nav>}
      <main className={home && source != null ? 'md:pt-[4.5rem]' : 'mx-auto max-w-[1500px] px-4 pt-5 md:px-8 md:pt-24'}>
        {src.error && <div className="mb-6"><Notice text={src.error} /></div>}
        {source != null || free ? <Outlet key={source} /> : src.loading ? <Spinner />
          : <Empty title="Adicione sua lista" text="Cole o link M3U, envie o arquivo ou use um portal Stalker/MAG. Canais, filmes e séries são separados sozinhos."><button className={btn} onClick={() => setAdding(true)}>Adicionar lista</button></Empty>}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-50 flex bg-nav pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Principal">
        {BOTTOM.map(([to, label, Icon]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `focus-inset relative flex flex-1 flex-col items-center gap-1 pb-3 pt-3.5 text-[11px] font-semibold ${isActive ? 'text-accent-text' : 'text-muted'}`}>
            {({ isActive }) => <>{isActive && <motion.span layoutId="tab" className="absolute top-0 h-1 w-9 rounded-b bg-accent" />}<Icon size={21} />{label}</>}
          </NavLink>
        ))}
      </nav>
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
  return (
    <ToastProvider>
      <Splash />
      {!logged ? <Login onDone={() => setLogged(true)} /> : (
        <BrowserRouter>
          <IptvProvider>
            <Routes>
              <Route element={<Layout />}>
                <Route index element={<Home />} />
                <Route path="guide" element={<Guide />} />
                <Route path="channels" element={<Channels />} />
                <Route path="watch/:id" element={<Watch />} />
                <Route path="movies" element={<Browse key="MOVIE" type="MOVIE" />} />
                <Route path="series" element={<Browse key="SERIES" type="SERIES" />} />
                <Route path="saved" element={<Saved />} />
                <Route path="search" element={<SearchPage />} />
                <Route path="profile" element={<Profile />} />
                <Route path="live" element={<Navigate to="/channels" replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </IptvProvider>
        </BrowserRouter>
      )}
    </ToastProvider>
  )
}
