// Intuit webhook receiver (no JWT: verify_jwt = false). Authenticated by the HMAC-SHA256 `intuit-signature` over the RAW body with the app's
// Verifier Token. Events are stored in an append-only, idempotent inbox (unique provider + key) and NOT acted on: the integration is one-way push,
// so the inbox is an audit trail and the hook for a future pull. Only ids, entity names and operations are stored — never payload bodies.
import { adminClient } from '../_shared/auth.ts'
import { safeLog } from '../_shared/integrations/http.ts'
import { verifyWebhook } from '../_shared/integrations/quickbooks.ts'

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 })
  const raw = await req.text()
  if (raw.length > 1_000_000) return new Response('Too large', { status: 413 })
  if (!(await verifyWebhook(raw, req.headers.get('intuit-signature'), Deno.env.get('QBO_WEBHOOK_VERIFIER') ?? ''))) return new Response('Invalid signature', { status: 401 })
  let body: { eventNotifications?: { realmId?: string; dataChangeEvent?: { entities?: { name?: string; id?: string; operation?: string; lastUpdated?: string }[] } }[] }
  try { body = JSON.parse(raw) } catch { return new Response('ok') }
  if (!Array.isArray(body.eventNotifications)) { safeLog('qbo_webhook_unrecognised_format'); return new Response('ok') }   // e.g. the newer CloudEvents format: not handled
  const admin = adminClient()
  let stored = 0
  for (const n of body.eventNotifications.slice(0, 50)) {
    const realm = String(n.realmId ?? '')
    if (!/^[0-9]{1,30}$/.test(realm)) continue
    const { data: conns } = await admin.from('integration_connections').select('id, org_id').eq('provider', 'quickbooks').eq('config->>realm_id', realm)
    for (const c of conns ?? []) {
      for (const e of (n.dataChangeEvent?.entities ?? []).slice(0, 100)) {
        const key = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${c.org_id}|${realm}|${e.name}|${e.id}|${e.operation}|${e.lastUpdated}`)))
        const { error } = await admin.from('integration_webhook_events').upsert({ org_id: c.org_id, connection_id: c.id, provider: 'quickbooks', idempotency_key: key, event_type: `${e.name}.${e.operation}`, payload: { realmId: realm, entity: e.name, id: e.id, operation: e.operation, lastUpdated: e.lastUpdated } }, { onConflict: 'provider,idempotency_key', ignoreDuplicates: true })
        if (!error) stored++
      }
    }
  }
  safeLog('qbo_webhook', { stored })
  return new Response('ok')       // always 200 once authenticated: Intuit expects a fast acknowledgement
})
