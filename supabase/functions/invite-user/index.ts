// Invitation-based account creation. Only this function (with the service-role key) can create users.
//  - Accounts are created through Supabase's standard invite e-mail: the invitee proves control of the address by following the link and
//    chooses their own password at /accept-invite. No password is ever generated, stored, or returned by this function.
//  - Every invitation belongs to ONE organisation (body.org_id). The caller's authority is read from organization_members:
//    a platform admin (super_admin) or that organisation's operations_manager may invite dispatcher, finance_officer and driver;
//    only a platform admin may grant operations_manager. No one can create a platform admin here.
//  - The role is stored in public.staff_invitations (server-side). The auth.users trigger consumes it, so the role can never be
//    chosen by the invitee or smuggled in through user_metadata.
import { adminClient, HttpError, requireCaller, requireOrgRole, userClient } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'

const STAFF = ['operations_manager', 'dispatcher', 'finance_officer']
const DRIVER_FIELDS = ['address', 'emergency_contact_name', 'emergency_contact_phone', 'years_experience', 'licence_number', 'licence_category', 'licence_expiry', 'qualifications', 'date_joined', 'licence_endorsements', 'licence_restrictions', 'medical_certificate_expiry']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST only')
    const caller = await requireCaller(req)
    const body = await req.json()
    const email = String(body.email ?? '').trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter a valid email address')
    const admin = adminClient()
    // SITE_URL is the secret to set (your Vercel production URL, no trailing slash). If it is missing, fall back to the Origin of the page that sent
    // the request so the link still lands on this app instead of the Auth project's default Site URL.
    const site = (Deno.env.get('SITE_URL') || req.headers.get('origin') || '').replace(/\/+$/, '')
    const redirectTo = `${site}/accept-invite`

    // ---- resend ---------------------------------------------------------------------------------------------------------
    if (body.resend) {
      const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager'])
      const { data: inv } = await admin.from('staff_invitations').select('role').eq('org_id', ctx.orgId).ilike('email', email).is('accepted_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!inv) throw new HttpError(404, 'No pending invitation for that email')
      if (ctx.role !== 'super_admin' && inv.role === 'operations_manager') throw new HttpError(403, 'Only a platform admin can resend that invitation')
      // The auth user already exists (created on first invite). Send a fresh link through the standard recovery flow; the link lands on
      // /reset-password. UNVERIFIED: confirm on a real project that recovery mail is delivered to a user who has not yet accepted the invite.
      const { error } = await admin.auth.resetPasswordForEmail(email, { redirectTo: `${site}/reset-password` })
      if (error) throw new HttpError(400, error.message)
      return json(req, { ok: true, resent: true })
    }

    // ---- new invitation ----------------------------------------------------------------------------------------------------
    const role = String(body.role ?? '')
    const fullName = String(body.full_name ?? '').trim()
    if (fullName.length < 2) throw new HttpError(400, 'Enter the person’s full name')
    if (role !== 'driver' && !STAFF.includes(role)) throw new HttpError(400, 'Unknown role')
    const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager'])
    if (role === 'operations_manager' && ctx.role !== 'super_admin') throw new HttpError(403, 'Only a platform admin can grant Operations Manager')

    const { data: existing } = await admin.from('profiles').select('id, role').ilike('email', email).maybeSingle()
    if (existing) {
      // Existing account: add a membership through the RPC AS THE CALLER (it re-checks authority). Drivers belong to exactly one organisation,
      // so a driver cannot be added to a second one (deactivate and re-invite instead).
      if (role === 'driver' || existing.role === 'driver') throw new HttpError(409, 'An account with that email already exists')
      const { error } = await userClient(req).rpc('add_org_member_by_email', { p_org: ctx.orgId, p_email: email, p_role: role })
      if (error) throw new HttpError(400, error.message)
      return json(req, { ok: true, added_existing: true })
    }

    let driverId: string | null = null
    if (role === 'driver') {
      const d: Record<string, unknown> = { created_by: caller.id, org_id: ctx.orgId }
      for (const k of DRIVER_FIELDS) if (body.driver?.[k] !== undefined && body.driver?.[k] !== '') d[k] = body.driver[k]
      const { data: row, error } = await admin.from('drivers').insert(d).select('id').single()
      if (error) throw new HttpError(400, error.code === '23505' ? 'That licence number is already registered to another driver' : error.message)
      driverId = row.id
    }

    const { error: invErr } = await admin.from('staff_invitations').insert({ email, full_name: fullName, role, driver_id: driverId, invited_by: caller.id, org_id: ctx.orgId })
    if (invErr) { if (driverId) await admin.from('drivers').delete().eq('id', driverId).eq('org_id', ctx.orgId); throw new HttpError(400, invErr.message) }

    // user_metadata carries a display name and the first-login flag; privileges come exclusively from staff_invitations.
    // must_change_password is cleared by the client when the invitee sets their own password (authService.setPassword).
    const { error: authErr } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo, data: { full_name: fullName, must_change_password: true } })
    if (authErr) {
      await admin.from('staff_invitations').delete().eq('org_id', ctx.orgId).ilike('email', email).is('accepted_at', null)
      if (driverId) await admin.from('drivers').delete().eq('id', driverId).eq('org_id', ctx.orgId)
      throw new HttpError(400, authErr.message)
    }
    return json(req, { ok: true, driver_id: driverId })
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    console.error(e)
    return json(req, { error: 'Unexpected error' }, 500)
  }
})
