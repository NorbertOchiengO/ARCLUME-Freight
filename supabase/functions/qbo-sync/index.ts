// Finance-facing actions for the QuickBooks connection. Body: { org_id, action }
//   push          -> one bounded pass of pending customers / invoices / payments (admin or finance officer)
//   catalog       -> QuickBooks service items and tax codes, for the mapping screen (admin)
//   save_mapping  -> { item_id, tax_map: { <ARCLUME tax code>: <QuickBooks TaxCode id> } } (admin)
import { adminClient, HttpError, requireCaller, requireOrgRole } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { ProviderError, safeLog } from '../_shared/integrations/http.ts'
import { catalog, pushAndRecord, withQuickBooks } from '../_shared/integrations/qbo-sync.ts'
import { getConnection, upsertConnection } from '../_shared/integrations/store.ts'

const ID = /^[A-Za-z0-9_-]{1,20}$/

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    const caller = await requireCaller(req)
    const body = await req.json()
    const admin = adminClient()
    if (body.action === 'push') {
      const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager', 'finance_officer'])
      return json(req, { stats: await pushAndRecord(admin, ctx.orgId) })
    }
    const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager'])
    if (body.action === 'catalog') return json(req, await withQuickBooks(admin, ctx.orgId, (c) => catalog(c)))
    if (body.action === 'save_mapping') {
      const conn = await getConnection(admin, ctx.orgId, 'quickbooks')
      if (!conn) throw new HttpError(409, 'QuickBooks is not connected')
      const itemId = String(body.item_id ?? '')
      if (!ID.test(itemId)) throw new HttpError(400, 'Choose a QuickBooks service item')
      const raw = body.tax_map && typeof body.tax_map === 'object' ? body.tax_map as Record<string, unknown> : {}
      const taxMap: Record<string, string> = {}
      for (const [k, v] of Object.entries(raw)) { if (!/^[a-z][a-z0-9_]{0,29}$/.test(k) || !ID.test(String(v))) throw new HttpError(400, 'Invalid tax mapping'); taxMap[k] = String(v) }
      await upsertConnection(admin, ctx.orgId, 'quickbooks', { config: { ...conn.config, item_id: itemId, tax_map: taxMap } })
      return json(req, { ok: true })
    }
    throw new HttpError(400, 'Unknown action')
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    if (e instanceof ProviderError) { safeLog('qbo_sync_failed', { status: e.status, message: e.message }); return json(req, { error: e.message }, e.status === 409 ? 409 : 502) }
    console.error(e); return json(req, { error: 'QuickBooks sync failed' }, 500)
  }
})
