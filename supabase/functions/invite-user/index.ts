// Invitation-based account creation. Only this function (with the service-role key) can create users.
//  - super_admin may invite any staff role or driver; operations_manager may invite drivers only.
//  - The role is stored in public.staff_invitations (server-side). The auth.users trigger consumes it, so the role can never be
//    chosen by the invitee or smuggled in through user_metadata.
import { adminClient, HttpError, requireCaller } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'

// New accounts start with this temporary password and must choose their own at first sign-in (user_metadata.must_change_password).
const DEFAULT_PASSWORD = Deno.env.get('DEFAULT_INVITE_PASSWORD') ?? 'Password123!'
const STAFF = ['super_admin', 'operations_manager', 'dispatcher', 'finance_officer']
const DRIVER_FIELDS = ['address', 'emergency_contact_name', 'emergency_contact_phone', 'years_experience', 'licence_number', 'licence_category', 'licence_expiry', 'qualifications', 'date_joined']

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST only')
    const caller = await requireCaller(req)
    const body = await req.json()
    const email = String(body.email ?? '').trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Enter a valid email address')
    const admin = adminClient()

    // ---- resend ---------------------------------------------------------------------------------------------------------
    if (body.resend) {
      if (!['super_admin', 'operations_manager'].includes(caller.role)) throw new HttpError(403, 'Not allowed')
      const { data: inv } = await admin.from('staff_invitations').select('role').ilike('email', email).is('accepted_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (!inv) throw new HttpError(404, 'No pending invitation for that email')
      if (caller.role !== 'super_admin' && inv.role !== 'driver') throw new HttpError(403, 'Only a Super Admin can resend staff invitations')
      // The auth user already exists (created on first invite): reset it to the temporary password again.
      const { data: prof } = await admin.from('profiles').select('id').ilike('email', email).maybeSingle()
      if (!prof) throw new HttpError(404, 'Account not found')
      const { error } = await admin.auth.admin.updateUserById(prof.id, { password: DEFAULT_PASSWORD, user_metadata: { must_change_password: true } })
      if (error) throw new HttpError(400, error.message)
      return json(req, { ok: true, resent: true, temporary_password: DEFAULT_PASSWORD })
    }

    // ---- new invitation ----------------------------------------------------------------------------------------------------
    const role = String(body.role ?? '')
    const fullName = String(body.full_name ?? '').trim()
    if (fullName.length < 2) throw new HttpError(400, 'Enter the person’s full name')
    if (role === 'driver') {
      if (!['super_admin', 'operations_manager'].includes(caller.role)) throw new HttpError(403, 'You cannot invite drivers')
    } else if (STAFF.includes(role)) {
      if (caller.role !== 'super_admin') throw new HttpError(403, 'Only a Super Admin can invite staff')
    } else throw new HttpError(400, 'Unknown role')

    const { data: existing } = await admin.from('profiles').select('id').ilike('email', email).maybeSingle()
    if (existing) throw new HttpError(409, 'An account with that email already exists')

    let driverId: string | null = null
    if (role === 'driver') {
      const d: Record<string, unknown> = { created_by: caller.id }
      for (const k of DRIVER_FIELDS) if (body.driver?.[k] !== undefined && body.driver?.[k] !== '') d[k] = body.driver[k]
      const { data: row, error } = await admin.from('drivers').insert(d).select('id').single()
      if (error) throw new HttpError(400, error.code === '23505' ? 'That licence number is already registered to another driver' : error.message)
      driverId = row.id
    }

    const { error: invErr } = await admin.from('staff_invitations').insert({ email, full_name: fullName, role, driver_id: driverId, invited_by: caller.id })
    if (invErr) { if (driverId) await admin.from('drivers').delete().eq('id', driverId); throw new HttpError(400, invErr.message) }

    // user_metadata carries a display name and the first-login flag; privileges come exclusively from staff_invitations.
    const { error: authErr } = await admin.auth.admin.createUser({ email, password: DEFAULT_PASSWORD, email_confirm: true, user_metadata: { full_name: fullName, must_change_password: true } })
    if (authErr) {
      await admin.from('staff_invitations').delete().ilike('email', email).is('accepted_at', null)
      if (driverId) await admin.from('drivers').delete().eq('id', driverId)
      throw new HttpError(400, authErr.message)
    }
    return json(req, { ok: true, driver_id: driverId, temporary_password: DEFAULT_PASSWORD })
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    console.error(e)
    return json(req, { error: 'Unexpected error' }, 500)
  }
})
