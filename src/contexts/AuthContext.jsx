import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { isSupabaseConfigured, supabase } from '../services/supabase/client.js'
import * as auth from '../services/auth/authService.js'
import { STAFF_ROLES } from '../lib/status.js'

const AuthCtx = createContext(null)

// Frontend permission map — a UX convenience only. The database (RLS + RPC checks) is the real enforcement.
export const PERMISSIONS = {
  super_admin: ['*'],
  operations_manager: ['drivers.manage', 'vehicles.manage', 'shipments.manage', 'dispatch.manage', 'routes.manage', 'tracking.view', 'attendance.manage', 'documents.manage', 'finance.view', 'expenses.review', 'reports.view', 'incidents.manage', 'audit.view', 'settings.view'],
  dispatcher: ['drivers.view', 'vehicles.view', 'shipments.manage', 'dispatch.manage', 'routes.manage', 'tracking.view', 'attendance.manage', 'documents.manage', 'reports.view', 'incidents.manage'],
  finance_officer: ['drivers.view', 'vehicles.view', 'shipments.view', 'finance.manage', 'finance.view', 'expenses.review', 'documents.view', 'reports.view', 'settings.view'],
  driver: [],
  customer: [],
}
export const can = (role, permission) => !!role && (PERMISSIONS[role]?.includes('*') || PERMISSIONS[role]?.includes(permission))

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: isSupabaseConfigured, session: null, profile: null, error: null })

  const loadProfile = useCallback(async (session) => {
    if (!session) { setState({ loading: false, session: null, profile: null, error: null }); return }
    try {
      const profile = await auth.getProfile(session.user.id)
      if (!profile || !profile.is_active) {
        await auth.signOut()
        setState({ loading: false, session: null, profile: null, error: 'This account is deactivated or has no profile. Contact your administrator.' })
        return
      }
      setState({ loading: false, session, profile, error: null })
    } catch (e) {
      setState({ loading: false, session, profile: null, error: e.message })
    }
  }, [])

  useEffect(() => {
    if (!supabase) return undefined
    let cancelled = false
    supabase.auth.getSession().then(({ data }) => { if (!cancelled) loadProfile(data.session) })
    // IMPORTANT: no awaited supabase calls directly inside the callback (can deadlock gotrue) — defer them.
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED') { setState((s) => (s.profile ? { ...s, session } : s)); return }
      setTimeout(() => loadProfile(session), 0)
    })
    return () => { cancelled = true; sub.subscription.unsubscribe() }
  }, [loadProfile])

  const value = useMemo(() => ({
    ...state,
    role: state.profile?.role ?? null,
    isStaff: STAFF_ROLES.includes(state.profile?.role),
    isDriver: state.profile?.role === 'driver',
    configured: isSupabaseConfigured,
    can: (p) => can(state.profile?.role, p),
    signIn: async (email, password) => { const res = await auth.signIn(email, password); return res },
    signOut: async () => { await auth.signOut(); setState({ loading: false, session: null, profile: null, error: null }) },
    refreshProfile: () => loadProfile(state.session),
    setProfile: (profile) => setState((s) => ({ ...s, profile })),
  }), [state, loadProfile])

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthCtx)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
