import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { isSupabaseConfigured, supabase } from '../services/supabase/client.js'
import * as auth from '../services/auth/authService.js'
import { STAFF_ROLES } from '../lib/status.js'
import { setActiveOrgId } from '../services/supabase/activeOrg.js'
import { listRegions } from '../services/regions/regionService.js'
import { setRegion } from '../lib/region.js'

const ORG_KEY = 'arclume.activeOrg'
let regionsCache = []
function applyRegion(orgs, orgId) {
  const code = orgs.find((o) => o.id === orgId)?.region_code
  const r = regionsCache.find((x) => x.code === code)
  setRegion(r || null, r?.taxCodes || [])
}
const readSavedOrg = () => { try { return localStorage.getItem(ORG_KEY) } catch { return null } }
const saveOrg = (id) => { try { localStorage.setItem(ORG_KEY, id) } catch { /* private mode */ } }
const pickOrg = (orgs, wanted) => (orgs.find((o) => o.id === wanted) || orgs.find((o) => o.is_intake) || orgs[0] || null)?.id ?? null

const AuthCtx = createContext(null)

// Frontend permission map — a UX convenience only. The database (RLS + RPC checks) is the real enforcement.
export const PERMISSIONS = {
  super_admin: ['*'],
  operations_manager: ['drivers.manage', 'vehicles.manage', 'shipments.manage', 'dispatch.manage', 'routes.manage', 'tracking.view', 'attendance.manage', 'documents.manage', 'finance.view', 'expenses.review', 'reports.view', 'incidents.manage', 'audit.view', 'settings.view', 'integrations.manage'],
  dispatcher: ['drivers.view', 'vehicles.view', 'shipments.manage', 'dispatch.manage', 'routes.manage', 'tracking.view', 'attendance.manage', 'documents.manage', 'reports.view', 'incidents.manage'],
  finance_officer: ['drivers.view', 'vehicles.view', 'shipments.view', 'finance.manage', 'finance.view', 'expenses.review', 'documents.view', 'reports.view', 'settings.view'],
  driver: [],
  customer: [],
}
export const can = (role, permission) => !!role && (PERMISSIONS[role]?.includes('*') || PERMISSIONS[role]?.includes(permission))

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: isSupabaseConfigured, session: null, profile: null, orgs: [], activeOrgId: null, error: null })

  const loadProfile = useCallback(async (session) => {
    if (!session) { setActiveOrgId(null); setState({ loading: false, session: null, profile: null, orgs: [], activeOrgId: null, error: null }); return }
    try {
      const profile = await auth.getProfile(session.user.id)
      if (!profile || !profile.is_active) {
        await auth.signOut()
        setState({ loading: false, session: null, profile: null, orgs: [], activeOrgId: null, error: 'This account is deactivated or has no profile. Contact your administrator.' })
        return
      }
      const orgs = await auth.getMyOrgs(profile)
      if (!orgs.length && profile.role !== 'customer') {
        await auth.signOut()
        setState({ loading: false, session: null, profile: null, orgs: [], activeOrgId: null, error: 'Your access to every organisation has been removed or suspended. Contact your administrator.' })
        return
      }
      const activeOrgId = pickOrg(orgs, readSavedOrg())
      setActiveOrgId(activeOrgId)   // before any page renders, so every query is already scoped
      regionsCache = await listRegions().catch(() => [])
      applyRegion(orgs, activeOrgId)
      setState({ loading: false, session, profile, orgs, activeOrgId, error: null })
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

  const activeRole = state.orgs.find((o) => o.id === state.activeOrgId)?.myRole ?? (state.profile?.role === 'customer' ? 'customer' : null)
  const value = useMemo(() => ({
    ...state,
    // The role is the person's role IN THE ACTIVE ORGANISATION (platform admins: super_admin everywhere).
    role: activeRole,
    activeOrg: state.orgs.find((o) => o.id === state.activeOrgId) || null,
    isPlatformAdmin: state.profile?.role === 'super_admin',
    isStaff: STAFF_ROLES.includes(activeRole),
    isDriver: activeRole === 'driver',
    configured: isSupabaseConfigured,
    can: (p) => can(activeRole, p),
    refreshRegions: async () => { regionsCache = await listRegions().catch(() => regionsCache); applyRegion(state.orgs, state.activeOrgId) },
    switchOrg: (id) => { if (!state.orgs.some((o) => o.id === id)) return; saveOrg(id); setActiveOrgId(id); applyRegion(state.orgs, id); setState((s) => ({ ...s, activeOrgId: id })) },
    signIn: async (email, password) => { const res = await auth.signIn(email, password); return res },
    signOut: async () => { await auth.signOut(); setActiveOrgId(null); setState({ loading: false, session: null, profile: null, orgs: [], activeOrgId: null, error: null }) },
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
