import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth } from './AuthContext.jsx'
import { useToast } from './ToastContext.jsx'
import * as svc from '../services/notifications/notificationsService.js'

const Ctx = createContext({ items: [], unread: 0, markAllRead() {}, markRead() {}, reload() {}, loading: false })

export function NotificationsProvider({ children }) {
  const { profile } = useAuth()
  const toast = useToast()
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)

  const reload = useCallback(async () => {
    if (!profile) return
    setLoading(true)
    try { setItems(await svc.listNotifications(60)) } catch { /* bell stays empty; not critical */ } finally { setLoading(false) }
  }, [profile])

  useEffect(() => { reload() }, [reload])

  // Realtime: new notification rows for this user arrive instantly (RLS-filtered).
  useEffect(() => {
    if (!profile) return undefined
    return svc.subscribeNotifications(profile.id, (n) => {
      setItems((xs) => [n, ...xs.filter((x) => x.id !== n.id)].slice(0, 60))
      const fn = n.severity === 'critical' ? toast.error : n.severity === 'warning' ? toast.warning : toast.info
      fn(n.body || n.title, { title: n.title })
    })
  }, [profile, toast])

  const markRead = useCallback(async (ids) => {
    setItems((xs) => xs.map((x) => (!ids || ids.includes(x.id) ? { ...x, read_at: x.read_at || new Date().toISOString() } : x)))
    try { await svc.markRead(ids) } catch { /* will re-sync on next load */ }
  }, [])

  const value = useMemo(() => ({ items, loading, unread: items.filter((i) => !i.read_at).length, markRead, markAllRead: () => markRead(null), reload }), [items, loading, markRead, reload])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export const useNotifications = () => useContext(Ctx)
