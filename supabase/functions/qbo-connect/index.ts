// Starts the QuickBooks consent flow for one organisation. The browser only receives the Intuit URL; the client id is public by design,
// the client secret never leaves the server. `state` is a random single-use value stored server-side (integration_oauth_states).
import { adminClient, HttpError, requireCaller, requireOrgRole } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { authorizeUrl } from '../_shared/integrations/quickbooks.ts'

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** return_to must be one of our own origins, otherwise the callback could redirect anywhere. */
export function safeReturn(returnTo: unknown, req: Request): string {
  let u: URL
  try { u = new URL(String(returnTo)) } catch { throw new HttpError(400, 'Invalid return address') }
  const allowed = [Deno.env.get('SITE_URL'), ...(Deno.env.get('ALLOWED_ORIGIN') ?? '').split(',')].map((s) => (s ?? '').trim()).filter((s) => s && s !== '*').map((s) => { try { return new URL(s).origin } catch { return '' } })
  const origin = req.headers.get('origin') ?? ''
  if (!allowed.includes(u.origin) && !(allowed.length === 0 && u.origin === origin)) throw new HttpError(400, 'The return address is not an allowed origin (set SITE_URL on the server)')
  return u.origin + u.pathname
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    const caller = await requireCaller(req)
    const body = await req.json()
    const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager'])
    const clientId = Deno.env.get('QBO_CLIENT_ID'), secret = Deno.env.get('QBO_CLIENT_SECRET')
    if (!clientId || !secret) throw new HttpError(501, 'QuickBooks is not configured on the server (the platform administrator must set QBO_CLIENT_ID and QBO_CLIENT_SECRET)')
    if (!Deno.env.get('INTEGRATION_ENC_KEY')) throw new HttpError(501, 'INTEGRATION_ENC_KEY is not configured on the server, so credentials cannot be stored')
    const returnTo = safeReturn(body.return_to, req)
    const state = b64url(crypto.getRandomValues(new Uint8Array(36)))
    const admin = adminClient()
    await admin.from('integration_oauth_states').delete().lt('created_at', new Date(Date.now() - 3600_000).toISOString())
    const { error } = await admin.from('integration_oauth_states').insert({ state, org_id: ctx.orgId, provider: 'quickbooks', profile_id: caller.id, return_to: returnTo })
    if (error) throw new HttpError(500, 'Could not start the connection')
    return json(req, { url: authorizeUrl({ clientId, redirectUri: `${Deno.env.get('SUPABASE_URL')}/functions/v1/qbo-callback`, state }) })
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    console.error(e); return json(req, { error: 'Could not start the QuickBooks connection' }, 500)
  }
})
