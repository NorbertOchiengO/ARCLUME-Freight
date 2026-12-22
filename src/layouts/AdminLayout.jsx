import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, Link } from 'react-router-dom'
import Wordmark from '../components/ui/Wordmark.jsx'
import { Bell, BarChart3, Boxes, CalendarCheck, ClipboardList, FileText, Gauge, LogOut, Map, Menu, Receipt, Route, Settings, ShieldAlert, Truck, Users, UserRound, Wallet, X, Send } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext.jsx'
import { useNotifications } from '../contexts/NotificationsContext.jsx'
import { Avatar } from '../components/app/primitives.jsx'
import { ROLE_LABELS } from '../lib/status.js'
import { fmtRelative } from '../lib/format.js'

const NAV = [
  { to: '/admin', label: 'Overview', icon: Gauge, end: true },
  { to: '/admin/shipments', label: 'Shipments', icon: Boxes, perm: 'shipments.view' },
  { to: '/admin/dispatch', label: 'Dispatch', icon: Send, perm: 'dispatch.manage' },
  { to: '/admin/routes', label: 'Routes', icon: Route, perm: 'routes.manage' },
  { to: '/admin/tracking', label: 'Live tracking', icon: Map, perm: 'tracking.view' },
  { to: '/admin/drivers', label: 'Drivers', icon: Users, perm: 'drivers.view' },
  { to: '/admin/vehicles', label: 'Vehicles', icon: Truck, perm: 'vehicles.view' },
  { to: '/admin/customers', label: 'Customers', icon: UserRound, perm: 'shipments.view' },
  { to: '/admin/attendance', label: 'Attendance', icon: CalendarCheck, perm: 'attendance.manage' },
  { to: '/admin/documents', label: 'Documents', icon: FileText, perm: 'documents.view' },
  { to: '/admin/finance', label: 'Finance', icon: Receipt, perm: 'finance.view' },
  { to: '/admin/expenses', label: 'Expenses', icon: Wallet, perm: 'expenses.review' },
  { to: '/admin/incidents', label: 'Incidents', icon: ShieldAlert, perm: 'incidents.manage' },
  { to: '/admin/quotes', label: 'Quote requests', icon: ClipboardList, perm: 'shipments.view' },
  { to: '/admin/reports', label: 'Reports', icon: BarChart3, perm: 'reports.view' },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
]

// Manage permissions imply view permissions for navigation purposes.
const allowed = (can, perm) => !perm || can(perm) || can(perm.replace('.view', '.manage'))

function Bell_() {
  const { items, unread, markRead, markAllRead } = useNotifications()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="true" aria-expanded={open} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        className="relative rounded-sm p-2 text-navy hover:bg-navy/5">
        <Bell size={20} />{unread > 0 && <span className="absolute right-0.5 top-0.5 grid min-w-[1.1rem] place-items-center rounded-full bg-orange px-1 text-[0.625rem] font-bold text-navy">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-sm border border-line bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3"><p className="font-bold text-navy">Notifications</p>
            {unread > 0 && <button type="button" onClick={markAllRead} className="text-xs font-semibold text-navy-2 hover:underline">Mark all read</button>}</div>
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {items.length === 0 && <li className="p-6 text-center text-sm text-slate">You’re all caught up.</li>}
            {items.map((n) => {
              const body = (<><p className={`text-sm ${n.read_at ? 'text-ink' : 'font-semibold text-navy'}`}>{n.title}</p>{n.body && <p className="text-xs text-slate">{n.body}</p>}<p className="mt-0.5 text-[0.6875rem] text-slate/80">{fmtRelative(n.created_at)}</p></>)
              return (
                <li key={n.id} className={n.read_at ? '' : 'bg-orange/5'}>
                  {n.link ? <Link to={n.link} onClick={() => { markRead([n.id]); setOpen(false) }} className="block px-4 py-3 hover:bg-warm">{body}</Link>
                    : <button type="button" onClick={() => markRead([n.id])} className="block w-full px-4 py-3 text-left hover:bg-warm">{body}</button>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

export default function AdminLayout() {
  const { profile, role, signOut, can, orgs, activeOrg, activeOrgId, switchOrg } = useAuth()
  const [menu, setMenu] = useState(false)
  const loc = useLocation()
  useEffect(() => setMenu(false), [loc.pathname])
  const nav = NAV.filter((n) => allowed(can, n.perm))

  const sidebar = (
    <nav aria-label="Admin" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
      {nav.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => `flex items-center gap-3 rounded-sm px-3 py-2.5 text-sm font-medium transition-colors ${isActive ? 'bg-orange text-navy' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
          <Icon size={18} aria-hidden="true" />{label}
        </NavLink>
      ))}
    </nav>
  )
  return (
    <div className="min-h-screen bg-warm lg:pl-64">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[60] focus:rounded-sm focus:bg-orange focus:px-3 focus:py-2 focus:font-semibold focus:text-navy">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-navy lg:flex">
        <Link to="/admin" aria-label="ARCLUME Freight operations" className="flex items-center gap-2 px-5 py-5"><Wordmark tone="dark" height={34} /><span className="text-sm font-semibold text-white/60">Ops</span></Link>
        {sidebar}
        <Link to="/" className="border-t border-white/10 px-6 py-3 text-xs text-white/60 hover:text-white">← Public website</Link>
      </aside>
      {menu && (
        <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-navy/60" onClick={() => setMenu(false)} aria-hidden="true" />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-navy"><div className="flex items-center justify-between px-5 py-4"><span className="text-lg font-extrabold text-white">ARCLUME Ops</span>
            <button type="button" onClick={() => setMenu(false)} aria-label="Close menu" className="rounded-sm p-1.5 text-white hover:bg-white/10"><X size={20} /></button></div>{sidebar}</aside></div>
      )}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-white/95 px-4 py-2.5 backdrop-blur sm:px-6">
        <button type="button" onClick={() => setMenu(true)} aria-label="Open menu" className="rounded-sm p-2 text-navy hover:bg-navy/5 lg:hidden"><Menu size={20} /></button>
        <div className="flex flex-1 items-center">
          {orgs.length > 1 ? (
            <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate">
              <span className="hidden sm:inline">Organisation</span>
              <select value={activeOrgId || ''} onChange={(e) => switchOrg(e.target.value)} aria-label="Switch organisation"
                className="max-w-[14rem] rounded-sm border border-line bg-white px-2 py-1.5 text-sm font-semibold normal-case tracking-normal text-navy">
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.code}){o.status !== 'active' ? ` · ${o.status}` : ''}</option>)}
              </select>
            </label>
          ) : activeOrg ? <span className="truncate text-sm font-semibold text-navy" title={activeOrg.code}>{activeOrg.name}</span> : null}
        </div>
        <Bell_ />
        <div className="hidden items-center gap-3 border-l border-line pl-4 sm:flex">
          <Avatar name={profile?.full_name} url={profile?.avatar_url} />
          <div className="leading-tight"><p className="text-sm font-semibold text-navy">{profile?.full_name}</p><p className="text-xs text-slate">{ROLE_LABELS[role]}</p></div>
        </div>
        <button type="button" onClick={signOut} className="inline-flex items-center gap-1.5 rounded-sm px-3 py-2 text-sm font-medium text-navy hover:bg-navy/5"><LogOut size={16} aria-hidden="true" /><span className="hidden sm:inline">Sign out</span><span className="sr-only sm:hidden">Sign out</span></button>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8"><Outlet key={activeOrgId} /></main>
    </div>
  )
}
