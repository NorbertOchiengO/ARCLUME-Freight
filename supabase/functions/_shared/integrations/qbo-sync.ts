// Orchestration for the QuickBooks push (service role). Every query filters by org_id; callers have already authorised the caller for `orgId`
// (or are the scheduler). ARCLUME is the source of truth: nothing is read back into invoices or payments.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4'
import { ProviderError, redact, safeLog } from './http.ts'
import { customerPayload, exchangeCode, faultOf, invoicePayload, MappingError, mustOk, needsRefresh, paymentPayload, qbo, qboQuote, refreshTokens } from './quickbooks.ts'
import type { QboConfig, QboCtx, Tokens } from './quickbooks.ts'
import { getConnection, readSecrets, recordRun, saveSecrets, upsertConnection } from './store.ts'

const MAX_ATTEMPTS = 8
const BACKOFF_MIN = [5, 15, 60, 360, 1440]

export const qboAppCreds = () => ({ id: Deno.env.get('QBO_CLIENT_ID') ?? '', secret: Deno.env.get('QBO_CLIENT_SECRET') ?? '' })

/** Stores the first token set after the consent screen. */
export async function storeInitialGrant(admin: SupabaseClient, orgId: string, profileId: string | null, code: string, realmId: string, redirectUri: string, environment: string) {
  const { id, secret } = qboAppCreds()
  if (!id || !secret) throw new ProviderError('QBO_CLIENT_ID / QBO_CLIENT_SECRET are not configured on the server', 0, false)
  const tokens = await exchangeCode(id, secret, code, redirectUri)
  const existing = await getConnection(admin, orgId, 'quickbooks')
  const ref = await saveSecrets(admin, orgId, tokens, existing?.secret_ref)
  await upsertConnection(admin, orgId, 'quickbooks', { status: 'connected', config: { ...(existing?.config ?? {}), realm_id: realmId, environment }, secret_ref: ref, created_by: profileId, last_error: null })
}

/** Runs `fn` with a valid access token while holding a short lease on the connection. Refresh-token rotation is persisted BEFORE the new access token is used. */
export async function withQuickBooks<T>(admin: SupabaseClient, orgId: string, fn: (ctx: QboCtx, cfg: QboConfig, connectionId: string) => Promise<T>): Promise<T> {
  const conn = await getConnection(admin, orgId, 'quickbooks')
  if (!conn) throw new ProviderError('QuickBooks is not connected', 409, false)
  if (!conn.enabled) throw new ProviderError('QuickBooks is switched off for this organisation', 409, false)
  const cfg = conn.config as QboConfig
  if (!cfg.realm_id) throw new ProviderError('QuickBooks connection is incomplete; reconnect', 409, false)
  const leaseUntil = new Date(Date.now() + 3 * 60_000).toISOString()
  const { data: got } = await admin.from('integration_connections').update({ lock_until: leaseUntil }).eq('id', conn.id).eq('org_id', orgId).or(`lock_until.is.null,lock_until.lt.${new Date().toISOString()}`).select('id')
  if (!got?.length) throw new ProviderError('A QuickBooks sync is already running for this organisation', 409, true)
  try {
    let tokens = await readSecrets(admin, orgId, conn.secret_ref) as unknown as Tokens
    if (needsRefresh(tokens)) {
      const { id, secret } = qboAppCreds()
      try { tokens = await refreshTokens(id, secret, tokens.refresh_token) }
      catch (e) {
        if (e instanceof ProviderError && (e.status === 400 || e.status === 401)) await admin.from('integration_connections').update({ status: 'error', last_error: 'QuickBooks needs to be reconnected.' }).eq('id', conn.id).eq('org_id', orgId)
        throw e
      }
      await saveSecrets(admin, orgId, tokens, conn.secret_ref)    // persist the rotated refresh token first
    }
    return await fn({ realmId: cfg.realm_id, environment: cfg.environment ?? 'sandbox', accessToken: tokens.access_token }, cfg, conn.id)
  } finally {
    await admin.from('integration_connections').update({ lock_until: null }).eq('id', conn.id).eq('org_id', orgId)
  }
}

type Link = { id: string; external_id: string | null; status: string; attempts: number; next_attempt_at: string }
async function getLink(admin: SupabaseClient, orgId: string, type: string, localId: string): Promise<Link | null> {
  const { data } = await admin.from('accounting_links').select('id, external_id, status, attempts, next_attempt_at').eq('org_id', orgId).eq('provider', 'quickbooks').eq('entity_type', type).eq('local_id', localId).maybeSingle()
  return (data as Link | null) ?? null
}
async function markOk(admin: SupabaseClient, orgId: string, type: string, localId: string, externalId: string, syncToken: string | null, warn: string | null = null) {
  await admin.from('accounting_links').upsert({ org_id: orgId, provider: 'quickbooks', entity_type: type, local_id: localId, external_id: externalId, external_sync_token: syncToken, status: warn ? 'mismatch' : 'synced', last_error: warn, last_attempt_at: new Date().toISOString(), last_synced_at: new Date().toISOString() }, { onConflict: 'org_id,provider,entity_type,local_id' })
}
async function markFail(admin: SupabaseClient, orgId: string, type: string, localId: string, prevAttempts: number, msg: string, retryable: boolean) {
  const attempts = prevAttempts + 1
  const give = !retryable || attempts >= MAX_ATTEMPTS
  const next = give ? new Date(Date.now() + 3650 * 86400_000) : new Date(Date.now() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000)
  await admin.from('accounting_links').upsert({ org_id: orgId, provider: 'quickbooks', entity_type: type, local_id: localId, status: 'failed', attempts, last_error: redact(msg).slice(0, 500), last_attempt_at: new Date().toISOString(), next_attempt_at: next.toISOString() }, { onConflict: 'org_id,provider,entity_type,local_id' })
}
const due = (l: Link | null) => !l || (l.status !== 'synced' && l.status !== 'mismatch' && l.attempts < MAX_ATTEMPTS && new Date(l.next_attempt_at).getTime() <= Date.now() + 1000)

export type PushStats = { customers: number; invoices: number; payments: number; failed: number; throttled: boolean }

async function ensureCustomer(admin: SupabaseClient, orgId: string, ctx: QboCtx, customerId: string): Promise<string> {
  const link = await getLink(admin, orgId, 'customer', customerId)
  if (link?.status === 'synced' && link.external_id) return link.external_id
  const { data: c } = await admin.from('customers').select('id, name, customer_code, email, phone, address, contact_name').eq('id', customerId).eq('org_id', orgId).maybeSingle()
  if (!c) throw new MappingError('The invoice\'s customer no longer exists.')
  const payload = customerPayload(c as Parameters<typeof customerPayload>[0])
  const r = await qbo(ctx, 'POST', '/customer', payload)
  if (!r.ok) {
    const f = faultOf(r.json)
    if (f && (f.code === '6240' || /duplicate/i.test(f.message))) {
      // A customer with this DisplayName already exists in QuickBooks: link to it instead of failing.
      const q = await qbo(ctx, 'GET', `/query?query=${encodeURIComponent(`select Id, SyncToken from Customer where DisplayName = ${qboQuote(payload.DisplayName)}`)}`)
      mustOk(q, 'customer lookup')
      const found = (q.json as { QueryResponse?: { Customer?: { Id: string; SyncToken: string }[] } })?.QueryResponse?.Customer?.[0]
      if (found) { await markOk(admin, orgId, 'customer', customerId, found.Id, found.SyncToken); return found.Id }
    }
    mustOk(r, 'customer')
  }
  const cust = (r.json as { Customer?: { Id: string; SyncToken: string } })?.Customer
  if (!cust?.Id) throw new ProviderError('QuickBooks answered without a customer id', 502, false)
  await markOk(admin, orgId, 'customer', customerId, cust.Id, cust.SyncToken)
  return cust.Id
}

async function pushPayments(admin: SupabaseClient, orgId: string, ctx: QboCtx, invoiceId: string, qboInvoiceId: string, qboCustomerId: string, stats: PushStats, limit: { left: number }) {
  const { data: pays } = await admin.from('payments').select('id, amount, paid_on, reference').eq('invoice_id', invoiceId).eq('org_id', orgId).order('paid_on')
  for (const p of pays ?? []) {
    if (limit.left <= 0) return
    const link = await getLink(admin, orgId, 'payment', p.id as string)
    if (!due(link) || link?.status === 'synced') continue
    limit.left--
    try {
      const r = await qbo(ctx, 'POST', '/payment', paymentPayload(p as { amount: number; paid_on: string; reference: string | null }, qboCustomerId, qboInvoiceId))
      mustOk(r, 'payment')
      const pay = (r.json as { Payment?: { Id: string; SyncToken: string } })?.Payment
      if (!pay?.Id) throw new ProviderError('QuickBooks answered without a payment id', 502, false)
      await markOk(admin, orgId, 'payment', p.id as string, pay.Id, pay.SyncToken); stats.payments++
    } catch (e) { if (await failure(admin, orgId, 'payment', p.id as string, link, e, stats)) return }
  }
}

/** Records a failed attempt. Returns true when the run must stop (throttled). */
async function failure(admin: SupabaseClient, orgId: string, type: string, localId: string, link: Link | null, e: unknown, stats: PushStats): Promise<boolean> {
  stats.failed++
  if (e instanceof ProviderError) {
    if (e.status === 401) throw e                                   // token problem: abort the whole run
    await markFail(admin, orgId, type, localId, link?.attempts ?? 0, e.message, e.retryable)
    if (e.status === 429) { stats.throttled = true; return true }
    return false
  }
  if (e instanceof MappingError) { await markFail(admin, orgId, type, localId, link?.attempts ?? 0, e.message, false); return false }
  throw e
}

/** One bounded pass: up to `limit` QuickBooks calls. Safe to run repeatedly; already-synced items are skipped. */
export async function pushPending(admin: SupabaseClient, orgId: string, ctx: QboCtx, cfg: QboConfig, limit = 40): Promise<PushStats> {
  const stats: PushStats = { customers: 0, invoices: 0, payments: 0, failed: 0, throttled: false }
  const budget = { left: limit }
  const { data: invoices } = await admin.from('invoices').select('id, reference, customer_id, issue_date, due_date, total, subtotal, vat_amount, notes, status').eq('org_id', orgId).in('status', ['issued', 'partially_paid', 'paid']).order('issued_at', { ascending: true }).limit(500)
  for (const inv of invoices ?? []) {
    if (budget.left <= 0 || stats.throttled) break
    const link = await getLink(admin, orgId, 'invoice', inv.id as string)
    let qboInvoiceId = link?.external_id ?? null
    if (!(link?.status === 'synced' || link?.status === 'mismatch')) {
      if (!due(link)) continue
      budget.left -= 2
      try {
        const hadCustomer = (await getLink(admin, orgId, 'customer', inv.customer_id as string))?.status === 'synced'
        const qboCustomerId = await ensureCustomer(admin, orgId, ctx, inv.customer_id as string)
        if (!hadCustomer) stats.customers++
        const { data: items } = await admin.from('invoice_items').select('description, quantity, unit_price, line_total, tax_code, tax_rate').eq('invoice_id', inv.id as string).eq('org_id', orgId).order('sort_order')
        const payload = invoicePayload(inv as Parameters<typeof invoicePayload>[0], (items ?? []) as Parameters<typeof invoicePayload>[1], qboCustomerId, cfg)
        const r = await qbo(ctx, 'POST', '/invoice', payload)
        mustOk(r, 'invoice')
        const q = (r.json as { Invoice?: { Id: string; SyncToken: string; TotalAmt?: number } })?.Invoice
        if (!q?.Id) throw new ProviderError('QuickBooks answered without an invoice id', 502, false)
        const diff = q.TotalAmt !== undefined ? Math.abs(Number(q.TotalAmt) - Number(inv.total)) : 0
        await markOk(admin, orgId, 'invoice', inv.id as string, q.Id, q.SyncToken, diff > 0.01 ? `QuickBooks total ${Number(q.TotalAmt).toFixed(2)} differs from ARCLUME total ${Number(inv.total).toFixed(2)}. Check the tax mapping.` : null)
        qboInvoiceId = q.Id; stats.invoices++
      } catch (e) { if (await failure(admin, orgId, 'invoice', inv.id as string, link, e, stats)) break; continue }
    }
    if (qboInvoiceId) {
      const custLink = await getLink(admin, orgId, 'customer', inv.customer_id as string)
      if (custLink?.external_id) await pushPayments(admin, orgId, ctx, inv.id as string, qboInvoiceId, custLink.external_id, stats, budget)
    }
  }
  safeLog('qbo_push', { org: orgId, ...stats })
  return stats
}

export async function pushAndRecord(admin: SupabaseClient, orgId: string): Promise<PushStats> {
  const started = new Date()
  try {
    return await withQuickBooks(admin, orgId, async (ctx, cfg, connectionId) => {
      const stats = await pushPending(admin, orgId, ctx, cfg)
      await recordRun(admin, { orgId, connectionId, provider: 'quickbooks', kind: 'push', startedAt: started, status: stats.failed ? 'partial' : 'ok', stats: { customers: stats.customers, invoices: stats.invoices, payments: stats.payments, failed: stats.failed }, error: stats.failed ? 'Some items failed; see the problem list.' : null })
      return stats
    })
  } catch (e) {
    // A whole-run failure (token, lease, network) is visible on the connection; a lease conflict is not a failure of the connection itself.
    if (e instanceof ProviderError && e.status !== 409) {
      const conn = await getConnection(admin, orgId, 'quickbooks')
      if (conn) await recordRun(admin, { orgId, connectionId: conn.id, provider: 'quickbooks', kind: 'push', startedAt: started, status: 'failed', error: e.message })
    }
    throw e
  }
}

/** Items and tax codes for the mapping screen. */
export async function catalog(ctx: QboCtx) {
  const q = async (sql: string) => { const r = await qbo(ctx, 'GET', `/query?query=${encodeURIComponent(sql)}`); mustOk(r, 'catalog request'); return (r.json as { QueryResponse?: Record<string, { Id: string; Name: string }[]> })?.QueryResponse ?? {} }
  const items = (await q("select Id, Name from Item where Type = 'Service' maxresults 200")).Item ?? []
  const taxCodes = (await q('select Id, Name from TaxCode maxresults 200')).TaxCode ?? []
  return { items: items.map((i) => ({ id: i.Id, name: i.Name })), tax_codes: taxCodes.map((t) => ({ id: t.Id, name: t.Name })) }
}
