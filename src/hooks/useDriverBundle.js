import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../contexts/AuthContext.jsx'
import { rpc } from '../services/supabase/helpers.js'
import { cacheBundle, readBundle } from '../services/offline/queue.js'
import { onQueueChange } from '../services/offline/queue.js'

/**
 * The driver's one-call data bundle. Falls back to the last cached copy when offline/unreachable and says so (`stale`).
 * Reloads when the offline queue drains so server-confirmed state replaces local assumptions.
 */
export function useDriverBundle() {
  const { profile } = useAuth()
  const [state, setState] = useState({ data: null, loading: true, error: null, stale: false, savedAt: null })
  const live = useRef(true)
  const load = useCallback(async () => {
    if (!profile) return
    setState((s) => ({ ...s, loading: true }))
    try {
      if (navigator.onLine === false) throw Object.assign(new Error('offline'), { isNetwork: true })
      const data = await rpc('driver_bundle')
      cacheBundle(profile.id, data)
      if (live.current) setState({ data, loading: false, error: null, stale: false, savedAt: data.fetched_at })
    } catch (e) {
      const cached = await readBundle(profile.id)
      if (!live.current) return
      if (cached?.data) setState({ data: cached.data, loading: false, error: null, stale: true, savedAt: cached.savedAt })
      else setState({ data: null, loading: false, error: e, stale: false, savedAt: null })
    }
  }, [profile])
  useEffect(() => { live.current = true; load(); return () => { live.current = false } }, [load])
  useEffect(() => {
    const on = () => load()
    window.addEventListener('online', on)
    const off = onQueueChange(() => { if (navigator.onLine !== false) load() })
    return () => { window.removeEventListener('online', on); off() }
  }, [load])
  return { ...state, reload: load }
}
