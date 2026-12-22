// The organisation the signed-in user is currently working in. This is a UI concept only:
// every query is filtered by it (see fromOrg) and the DATABASE decides what the user may actually
// see or change (organization_members + RLS). Changing it never grants access.
let activeOrgId = null
const listeners = new Set()

export const getActiveOrgId = () => activeOrgId

export function setActiveOrgId(id) {
  const next = id || null
  if (next === activeOrgId) return
  activeOrgId = next
  listeners.forEach((fn) => { try { fn(next) } catch { /* listener errors must not break switching */ } })
}

export function onActiveOrgChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function requireActiveOrg() {
  if (!activeOrgId) throw Object.assign(new Error('No organisation selected yet. Please wait a moment or sign in again.'), { friendly: true })
  return activeOrgId
}
