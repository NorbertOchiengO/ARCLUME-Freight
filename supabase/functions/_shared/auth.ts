import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4'

// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase into every Edge Function.
// The service-role key exists ONLY here, on the server — never in the browser bundle.
export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
}

/** Client that acts AS the caller (their JWT), so Row Level Security applies exactly as in the app. */
export function userClient(req: Request): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false },
  })
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

/** Verifies the JWT and loads the caller's active profile. */
export async function requireCaller(req: Request): Promise<{ id: string; role: string; email: string }> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'Sign in required')
  const admin = adminClient()
  const { data: u, error } = await admin.auth.getUser(token)
  if (error || !u.user) throw new HttpError(401, 'Invalid or expired session')
  const { data: p } = await admin.from('profiles').select('id, role, email, is_active').eq('id', u.user.id).single()
  if (!p || !p.is_active) throw new HttpError(403, 'Account is not active')
  return { id: p.id, role: p.role, email: p.email }
}

/**
 * Role the caller holds in ONE organisation, read from organization_members (never from the request or the JWT).
 * A platform admin (profiles.role = 'super_admin') counts as `super_admin` in every non-archived organisation.
 * adminClient() bypasses RLS, so every function that uses it must call this first and then filter by org_id.
 */
export async function requireOrgRole(caller: { id: string; role: string }, orgId: unknown, allowed: string[]): Promise<{ orgId: string; role: string }> {
  const id = String(orgId ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, 'org_id required')
  const admin = adminClient()
  const { data: org } = await admin.from('organizations').select('id, status').eq('id', id).maybeSingle()
  // Same message for "no such organisation" and "not yours": no existence oracle.
  const denied = new HttpError(403, 'You do not have access to that organisation')
  if (!org || org.status === 'archived') throw denied
  let role: string | null = null
  if (caller.role === 'super_admin') role = 'super_admin'
  else {
    const { data: m } = await admin.from('organization_members').select('org_role, status').eq('org_id', id).eq('profile_id', caller.id).maybeSingle()
    if (m && m.status === 'active') role = m.org_role
  }
  if (!role || !allowed.includes(role)) throw denied
  return { orgId: id, role }
}
