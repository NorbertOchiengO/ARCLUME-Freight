// The active organisation's region profile (currency, locale, units, tax label, feature flags).
// A module-level store (same pattern as services/supabase/activeOrg.js) so the plain formatting helpers in lib/format.js can read it
// without prop drilling. AuthContext sets it whenever the active organisation changes. NOTHING here has a built-in region:
// before a profile is loaded, formatting falls back to the browser locale and shows no currency symbol.
let current = null
const listeners = new Set()

export const getRegion = () => current
export function setRegion(profile, taxCodes = []) {
  current = profile ? { ...profile, taxCodes } : null
  listeners.forEach((fn) => fn(current))
}
export const onRegionChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }

export const regionFeature = (flag) => !!getRegion()?.features?.[flag]
export const taxLabel = () => getRegion()?.tax_label || 'Tax'
export const identifierLabel = (key, fallback) => getRegion()?.identifier_labels?.[key] || fallback
