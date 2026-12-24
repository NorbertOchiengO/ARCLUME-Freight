// Intuit redirects the browser here after consent (no JWT: verify_jwt = false in config.toml). It authenticates ITSELF with the single-use `state`
// created by qbo-connect, then redirects back to the app. Tokens are never put in a URL or a log; the user only sees connected / error.
import { adminClient } from '../_shared/auth.ts'
import { ProviderError, safeLog } from '../_shared/integrations/http.ts'
import { storeInitialGrant } from '../_shared/integrations/qbo-sync.ts'

const page = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const state = url.searchParams.get('state') ?? ''
  const admin = adminClient()
  // Atomic single use: only the first caller flips used_at.
  const { data: row } = state.length >= 32 ? await admin.from('integration_oauth_states').update({ used_at: new Date().toISOString() }).eq('state', state).is('used_at', null).gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString()).select('org_id, profile_id, return_to').maybeSingle() : { data: null }
  if (!row) return page(400, 'This QuickBooks link has expired or was already used. Go back to the app and press Connect again.')
  const back = (result: string, reason?: string) => Response.redirect(`${row.return_to}?tab=integrations&qbo=${result}${reason ? `&reason=${encodeURIComponent(reason)}` : ''}`, 302)
  try {
    if (url.searchParams.get('error')) return back('error', 'declined')
    const code = url.searchParams.get('code'), realm = url.searchParams.get('realmId')
    if (!code || !realm || !/^[0-9]{1,30}$/.test(realm)) return back('error', 'incomplete')
    await storeInitialGrant(admin, row.org_id as string, row.profile_id as string, code, realm, `${Deno.env.get('SUPABASE_URL')}/functions/v1/qbo-callback`, Deno.env.get('QBO_ENVIRONMENT') === 'production' ? 'production' : 'sandbox')
    return back('connected')
  } catch (e) {
    safeLog('qbo_callback_failed', { message: e instanceof ProviderError ? e.message : 'unexpected error' })
    return back('error', e instanceof ProviderError ? 'provider' : 'server')
  }
})
