import { useEffect, useState } from 'react'
import { NavLink, Outlet, Link } from 'react-router-dom'
import { Bell, CloudOff, Home, Package, Route as RouteIcon, TriangleAlert, User, RefreshCw } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.jsx'
import { useNotifications } from '../contexts/NotificationsContext.jsx'
import { useOnlineStatus } from '../hooks/useOnlineStatus.js'
import { queue, onQueueChange } from '../services/offline/queue.js'

const TABS = [
  { to: '/driver', label: 'Today', icon: Home, end: true },
  { to: '/driver/assignments', label: 'Runs', icon: Package },
  { to: '/driver/journey', label: 'Journey', icon: RouteIcon },
  { to: '/driver/incidents', label: 'Report', icon: TriangleAlert },
  { to: '/driver/profile', label: 'Me', icon: User },
]

function useQueueState() {
  const [items, setItems] = useState([])
  useEffect(() => {
    let live = true
    const load = () => queue.list().then((x) => live && setItems(x)).catch(() => {})
    load()
    const off = onQueueChange(load)
    return () => { live = false; off() }
  }, [])
  return items
}

export default function DriverLayout() {
  const { profile, activeOrgId } = useAuth()
  const { unread } = useNotifications()
  const online = useOnlineStatus()
  const items = useQueueState()
  const pending = items.filter((i) => i.status !== 'failed').length
  const failed = items.filter((i) => i.status === 'failed').length
  const [syncing, setSyncing] = useState(false)

  // Replay the queue whenever we come back online and on mount.
  useEffect(() => { if (online) queue.flush().catch(() => {}) }, [online])
  async function sync() { setSyncing(true); try { await queue.flush() } finally { setSyncing(false) } }

  return (
    <div className="min-h-screen bg-warm pb-24">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-sm focus:bg-orange focus:px-3 focus:py-2 focus:font-semibold focus:text-navy">Skip to content</a>
      <header className="sticky top-0 z-20 flex items-center justify-between bg-navy px-4 py-3 text-white">
        <div className="flex items-center gap-3"><img src="/logo.png" alt="ARCLUME Freight" className="h-9 w-auto rounded bg-white px-1.5 py-0.5" /><div className="leading-tight"><p className="text-xs text-white/60">Driver</p><p className="font-bold">{profile?.full_name}</p></div></div>
        <Link to="/driver/notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} className="relative rounded-sm p-2 hover:bg-white/10"><Bell size={22} />
          {unread > 0 && <span className="absolute right-0.5 top-0.5 grid min-w-[1.1rem] place-items-center rounded-full bg-orange px-1 text-[0.625rem] font-bold text-navy">{unread}</span>}</Link>
      </header>
      {!online && <div role="status" className="flex items-center gap-2 bg-amber-100 px-4 py-2 text-sm font-medium text-amber-900"><CloudOff size={16} aria-hidden="true" />You’re offline. Changes are saved on this device and will sync when you reconnect.</div>}
      {(pending > 0 || failed > 0) && (
        <div role="status" className={`flex items-center justify-between gap-3 px-4 py-2 text-sm ${failed ? 'bg-red-100 text-red-900' : 'bg-blue-50 text-blue-900'}`}>
          <span>{pending > 0 && `${pending} change${pending > 1 ? 's' : ''} waiting to sync. `}{failed > 0 && `${failed} could not be saved — open Me → Sync issues.`}</span>
          {online && <button type="button" onClick={sync} disabled={syncing} className="inline-flex items-center gap-1 font-semibold underline"><RefreshCw size={14} className={syncing ? 'animate-spin' : ''} aria-hidden="true" />Sync now</button>}
        </div>
      )}
      <main id="main" tabIndex={-1} className="mx-auto max-w-2xl px-4 py-5"><Outlet key={activeOrgId} /></main>
      <nav aria-label="Driver" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto flex max-w-2xl">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <li key={to} className="flex-1">
              <NavLink to={to} end={end} className={({ isActive }) => `flex min-h-[3.5rem] flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-semibold ${isActive ? 'text-orange-dark' : 'text-slate'}`}>
                <Icon size={22} aria-hidden="true" />{label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  )
}
