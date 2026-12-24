// Scheduled entry point (Supabase scheduled function, pg_cron + pg_net, or any external cron): pushes pending QuickBooks items for every enabled
// connection. Authenticated by the shared secret CRON_SECRET in the `x-cron-secret` header, compared in constant time. No user JWT.
import { adminClient } from '../_shared/auth.ts'
import { ProviderError, safeLog } from '../_shared/integrations/http.ts'
import { pushAndRecord } from '../_shared/integrations/qbo-sync.ts'

const same = (a: string, b: string) => { if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  if (!same(req.headers.get('x-cron-secret') ?? '', Deno.env.get('CRON_SECRET') ?? '')) return new Response('Forbidden', { status: 403 })
  const admin = adminClient()
  const { data: conns } = await admin.from('integration_connections').select('org_id').eq('provider', 'quickbooks').eq('enabled', true).eq('status', 'connected').order('last_sync_at', { ascending: true, nullsFirst: true }).limit(20)
  const out: { orgs: number; ok: number; failed: number } = { orgs: conns?.length ?? 0, ok: 0, failed: 0 }
  for (const c of conns ?? []) {
    try { await pushAndRecord(admin, c.org_id as string); out.ok++ }
    catch (e) { out.failed++; safeLog('integration_sync_org_failed', { org: c.org_id, message: e instanceof ProviderError ? e.message : 'unexpected error' }) }    // one organisation never blocks another
  }
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } })
})
