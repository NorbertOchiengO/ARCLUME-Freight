import { requireActiveOrg } from '../supabase/activeOrg.js'
import { requireSupabase, supabase } from '../supabase/client.js'
import { friendlyError } from '../../lib/errors.js'

export async function signIn(email, password) {
  const { data, error } = await requireSupabase().auth.signInWithPassword({ email: email.trim(), password })
  if (error) {
    // Do not reveal which part was wrong.
    if (/invalid login/i.test(error.message)) throw Object.assign(new Error('Incorrect email or password.'), { friendly: true })
    throw friendlyError(error)
  }
  return data
}
export const signOut = async () => { if (supabase) await supabase.auth.signOut() }

export async function sendPasswordReset(email) {
  const { error } = await requireSupabase().auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` })
  if (error) throw friendlyError(error)
}

/** Used by both the password-reset and the invitation-acceptance screens (the user arrives with a recovery/invite session). */
export async function setPassword(password) {
  const sb = requireSupabase()
  const { error } = await sb.auth.updateUser({ password, data: { must_change_password: false } })
  if (error) throw friendlyError(error)
  await sb.rpc('mark_profile_activated')
}

export async function getProfile(userId) {
  const { data, error } = await requireSupabase().from('profiles').select('*').eq('id', userId).maybeSingle()
  if (error) throw friendlyError(error)
  return data
}

export async function updateOwnProfile(userId, patch) {
  const { data, error } = await requireSupabase().from('profiles')
    .update({ full_name: patch.full_name, phone: patch.phone || null, avatar_path: patch.avatar_path })
    .eq('id', userId).select().single()
  if (error) throw friendlyError(error)
  return data
}

/** Where each role lands after login. */
export const homeForRole = (role) => (role === 'driver' ? '/driver' : ['super_admin', 'operations_manager', 'dispatcher', 'finance_officer'].includes(role) ? '/admin' : '/')

/**
 * Staff & driver invitations. The privileged work (service role) happens in the `invite-user` Edge Function;
 * the browser never sees a service key.
 */
export async function inviteUser({ email, full_name, role, driver }) {
  const { data, error } = await requireSupabase().functions.invoke('invite-user', { body: { org_id: requireActiveOrg(), email, full_name, role, driver } })
  if (error) {
    let msg = error.message
    try { const body = await error.context?.json?.(); if (body?.error) msg = body.error } catch { /* ignore */ }
    throw Object.assign(new Error(msg), { friendly: true })
  }
  if (data?.error) throw Object.assign(new Error(data.error), { friendly: true })
  return data
}
export async function resendInvite(email) {
  const { data, error } = await requireSupabase().functions.invoke('invite-user', { body: { org_id: requireActiveOrg(), email, resend: true } })
  if (error || data?.error) throw Object.assign(new Error(data?.error || error.message), { friendly: true })
  return data
}

/** Organisations the person can work in, with their role in each. Platform admins get every organisation as 'super_admin'. */
export async function getMyOrgs(profile) {
  const sb = requireSupabase()
  const { data: orgs, error } = await sb.from('organizations').select('id, code, name, slug, status, is_intake, region_code').order('name')
  if (error) throw error
  if (profile.role === 'super_admin') return orgs.map((o) => ({ ...o, myRole: 'super_admin' }))
  const { data: mem, error: e2 } = await sb.from('organization_members').select('org_id, org_role').eq('profile_id', profile.id).eq('status', 'active')
  if (e2) throw e2
  const roles = new Map(mem.map((m) => [m.org_id, m.org_role]))
  return orgs.filter((o) => roles.has(o.id)).map((o) => ({ ...o, myRole: roles.get(o.id) }))
}
