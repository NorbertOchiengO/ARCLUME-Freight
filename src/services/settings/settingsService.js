import { from, rpc, unwrap, fromOrg } from '../supabase/helpers.js'
import { requireActiveOrg } from '../supabase/activeOrg.js'

// Organisation settings (company / finance / operations). Writes are limited to platform admins by RLS.
export const listSettings = async () => {
  const rows = await unwrap(fromOrg('organization_settings').select('*'))
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}
export const saveSetting = (key, value) => unwrap(fromOrg('organization_settings').update({ value }).eq('key', key).select().single())

// Members of the active organisation (authority lives in organization_members, not in profiles.role).
export const listMembers = () => unwrap(
  from('organization_members')
    .select('org_role, status, created_at, profile:profiles!organization_members_profile_id_fkey(id, full_name, email, phone, is_active, role, activated_at, last_seen_at)')
    .eq('org_id', requireActiveOrg()).order('created_at'),
)
export const setMemberRole = (profileId, role) => rpc('set_member_role', { p_org: requireActiveOrg(), p_profile: profileId, p_role: role })
export const setMemberStatus = (profileId, active) => rpc('set_member_status', { p_org: requireActiveOrg(), p_profile: profileId, p_status: active ? 'active' : 'revoked' })
export const updateMemberProfile = (profileId, { full_name, phone }) => rpc('update_member_profile', { p_org: requireActiveOrg(), p_profile: profileId, p_full_name: full_name, p_phone: phone ?? null })

// Platform level (super admin only; the database refuses anyone else).
export const listOrganizations = () => unwrap(from('organizations').select('*').order('name'))
export const createOrganization = ({ code, name, slug, region }) => rpc('create_organization', { p_code: code, p_name: name, p_slug: slug || null, p_region: region || 'GB' })
export const updateOrganization = (id, patch) => rpc('update_organization', {
  p_id: id, p_name: patch.name ?? null, p_slug: patch.slug ?? null, p_status: patch.status ?? null, p_region: patch.region ?? null, p_make_intake: !!patch.makeIntake,
})
// audit_logs.actor_id has no foreign key to profiles (log rows must outlive users), so names are looked up separately.
export const listAudit = async ({ table, limit = 100 } = {}) => {
  let q = fromOrg('audit_logs').select('*').order('created_at', { ascending: false }).limit(limit)
  if (table) q = q.eq('table_name', table)
  const rows = await unwrap(q)
  const ids = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))]
  if (!ids.length) return rows
  const people = await unwrap(from('profiles').select('id, full_name').in('id', ids))
  const names = new Map(people.map((p) => [p.id, p.full_name]))
  return rows.map((r) => ({ ...r, profiles: r.actor_id ? { full_name: names.get(r.actor_id) || null } : null }))
}
