// QuickBooks Online adapter: OAuth 2.0 (authorization-code flow), token refresh with rotation, and the three one-way pushes
// (Customer, Invoice, Payment). Endpoints and shapes follow Intuit's docs as read in Phase 3:
//   authorize  https://appcenter.intuit.com/connect/oauth2   (client_id, response_type=code, scope=com.intuit.quickbooks.accounting, redirect_uri, state)
//   callback   ?code=&state=&realmId=
//   token      POST https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer   (Basic client_id:client_secret; form body)
//   API        https://quickbooks.api.intuit.com | https://sandbox-quickbooks.api.intuit.com  /v3/company/<realmId>/<entity>?minorversion=<n>
//   limits     500 requests/min and 10 requests/s per realm; 429 means back off.
// NOT VERIFIED against a live company (no credentials in this environment): exact validation-error codes (e.g. the duplicate-name code),
// per-country tax behaviour, and whether the Kenyan edition of QuickBooks Online is available to the organisation.
import { typedFetch, ProviderError, redact } from './http.ts'
import type { HttpResult } from './http.ts'

export const QBO_AUTH_URL = 'https://appcenter.intuit.com/connect/oauth2'
export const QBO_TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer'
export const QBO_SCOPE = 'com.intuit.quickbooks.accounting'
export const QBO_MINOR_VERSION = 75
export const apiBase = (env: string) => (env === 'production' ? 'https://quickbooks.api.intuit.com' : 'https://sandbox-quickbooks.api.intuit.com')

type Opts = { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> }
export type Tokens = { access_token: string; refresh_token: string; expires_at: string; refresh_expires_at: string | null }

export function authorizeUrl(p: { clientId: string; redirectUri: string; state: string }): string {
  return `${QBO_AUTH_URL}?${new URLSearchParams({ client_id: p.clientId, response_type: 'code', scope: QBO_SCOPE, redirect_uri: p.redirectUri, state: p.state })}`
}

const basic = (id: string, secret: string) => 'Basic ' + btoa(`${id}:${secret}`)

function toTokens(j: Record<string, unknown>, now: Date): Tokens {
  const access = String(j.access_token ?? ''), refresh = String(j.refresh_token ?? '')
  if (!access || !refresh) throw new ProviderError('QuickBooks did not return tokens', 502, false)
  const exp = Number(j.expires_in), rexp = Number(j.x_refresh_token_expires_in)
  return {
    access_token: access, refresh_token: refresh,
    expires_at: new Date(now.getTime() + (Number.isFinite(exp) ? exp : 3600) * 1000).toISOString(),
    refresh_expires_at: Number.isFinite(rexp) ? new Date(now.getTime() + rexp * 1000).toISOString() : null,
  }
}
async function tokenCall(clientId: string, clientSecret: string, form: Record<string, string>, o: Opts, now: Date): Promise<Tokens> {
  const r = await typedFetch(QBO_TOKEN_URL, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basic(clientId, clientSecret) }, body: new URLSearchParams(form).toString(), ...o, retries: 1 })
  if (!r.ok) throw new ProviderError(r.status === 400 || r.status === 401 ? 'QuickBooks refused the authorisation (reconnect needed).' : `QuickBooks token service answered ${r.status}`, r.status, r.status >= 500)
  return toTokens((r.json ?? {}) as Record<string, unknown>, now)
}
export const exchangeCode = (clientId: string, clientSecret: string, code: string, redirectUri: string, o: Opts = {}, now = new Date()) =>
  tokenCall(clientId, clientSecret, { grant_type: 'authorization_code', code, redirect_uri: redirectUri }, o, now)
/** Refresh tokens ROTATE: the response carries a new refresh token and the caller must persist it BEFORE using the access token. */
export const refreshTokens = (clientId: string, clientSecret: string, refreshToken: string, o: Opts = {}, now = new Date()) =>
  tokenCall(clientId, clientSecret, { grant_type: 'refresh_token', refresh_token: refreshToken }, o, now)

export const needsRefresh = (t: Tokens, now = new Date(), marginMs = 120_000) => new Date(t.expires_at).getTime() - now.getTime() < marginMs

/** First error of a QuickBooks Fault, as short text. Never includes request bodies. */
export function faultOf(json: unknown): { code: string | null; message: string } | null {
  const e = (json as { Fault?: { Error?: { code?: string; Message?: string; Detail?: string }[] } } | null)?.Fault?.Error?.[0]
  return e ? { code: e.code ?? null, message: [e.Message, e.Detail].filter(Boolean).join(': ').slice(0, 300) } : null
}

export type QboCtx = { realmId: string; environment: string; accessToken: string } & Opts
export async function qbo(ctx: QboCtx, method: 'GET' | 'POST', path: string, body?: unknown): Promise<HttpResult> {
  const sep = path.includes('?') ? '&' : '?'
  const r = await typedFetch(`${apiBase(ctx.environment)}/v3/company/${encodeURIComponent(ctx.realmId)}${path}${sep}minorversion=${QBO_MINOR_VERSION}`, {
    method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.accessToken}` }, body: body === undefined ? undefined : JSON.stringify(body), fetchImpl: ctx.fetchImpl, sleep: ctx.sleep, timeoutMs: 20_000, retries: 2,
  })
  if (r.status === 401) throw new ProviderError('QuickBooks rejected the access token (reconnect may be needed).', 401, false)
  if (r.status === 429) throw new ProviderError('QuickBooks rate limit reached; will retry later.', 429, true)
  return r
}
/** Throws a ProviderError carrying the Fault text for any non-2xx result. */
export function mustOk(r: HttpResult, what: string): void {
  if (r.ok) return
  const f = faultOf(r.json)
  throw new ProviderError(`QuickBooks rejected the ${what}${f ? ` (${f.code ?? r.status}): ${redact(f.message)}` : ` (${r.status})`}`, r.status, r.status >= 500)
}

// ---------------------------------------------------------------------------
// Mappers (pure). They refuse to guess: a missing mapping is an error the user can fix, not a silent default.
// ---------------------------------------------------------------------------
export class MappingError extends Error {}
const money = (n: unknown) => Math.round(Number(n) * 100) / 100
const clip = (s: unknown, n: number) => (s === null || s === undefined || String(s).trim() === '' ? undefined : String(s).trim().slice(0, n))

export type QboConfig = { realm_id?: string; environment?: string; item_id?: string; tax_map?: Record<string, string> }

export function customerPayload(c: { name: string; customer_code?: string | null; email?: string | null; phone?: string | null; address?: string | null; contact_name?: string | null }) {
  return {
    // DisplayName must be unique across customers, vendors and employees in the company, so the ARCLUME code is appended.
    DisplayName: clip(c.customer_code ? `${c.name} (${c.customer_code})` : c.name, 500) as string,
    CompanyName: clip(c.name, 50), GivenName: undefined,
    ...(clip(c.email, 100) ? { PrimaryEmailAddr: { Address: clip(c.email, 100) } } : {}),
    ...(clip(c.phone, 21) ? { PrimaryPhone: { FreeFormNumber: clip(c.phone, 21) } } : {}),
    ...(clip(c.address, 500) ? { BillAddr: { Line1: clip(c.address, 500) } } : {}),
  }
}

type Item = { description: string | null; quantity: number | null; unit_price: number | null; line_total: number; tax_code: string | null; tax_rate: number | null }
export function invoicePayload(inv: { reference: string; issue_date: string; due_date: string | null; total: number; subtotal: number; vat_amount: number; notes?: string | null }, items: Item[], qboCustomerId: string, cfg: QboConfig) {
  if (!cfg.item_id) throw new MappingError('Choose the QuickBooks service item that freight lines are booked to (Settings → Integrations → QuickBooks).')
  if (!items.length) throw new MappingError('The invoice has no lines.')
  if (inv.reference.length > 21) throw new MappingError(`QuickBooks limits invoice numbers to 21 characters; "${inv.reference}" is longer.`)
  let usedTaxMap = false
  const Line = items.map((it, i) => {
    const amount = money(it.line_total)
    const detail: Record<string, unknown> = { ItemRef: { value: cfg.item_id } }
    if (it.quantity && it.unit_price && Math.abs(money(Number(it.quantity) * Number(it.unit_price)) - amount) <= 0.01) { detail.Qty = Number(it.quantity); detail.UnitPrice = Number(it.unit_price) }
    const taxed = Number(it.tax_rate ?? 0) > 0
    const mapped = it.tax_code ? cfg.tax_map?.[it.tax_code] : undefined
    if (taxed && !mapped) throw new MappingError(`Line ${i + 1} uses tax code "${it.tax_code ?? 'none'}", which is not mapped to a QuickBooks tax code (Settings → Integrations → QuickBooks).`)
    if (mapped) { detail.TaxCodeRef = { value: mapped }; usedTaxMap = true }
    return { DetailType: 'SalesItemLineDetail', Amount: amount, Description: clip(it.description, 4000), SalesItemLineDetail: detail }
  })
  return {
    DocNumber: inv.reference, TxnDate: inv.issue_date, ...(inv.due_date ? { DueDate: inv.due_date } : {}),
    CustomerRef: { value: qboCustomerId }, Line,
    // ARCLUME line amounts exclude tax; say so when QuickBooks tax codes are supplied.
    ...(usedTaxMap ? { GlobalTaxCalculation: 'TaxExcluded' } : {}),
    PrivateNote: clip(`ARCLUME ${inv.reference}`, 4000),
  }
}

export function paymentPayload(p: { amount: number; paid_on: string; reference: string | null }, qboCustomerId: string, qboInvoiceId: string) {
  return {
    CustomerRef: { value: qboCustomerId }, TotalAmt: money(p.amount), TxnDate: p.paid_on, ...(clip(p.reference, 21) ? { PaymentRefNum: clip(p.reference, 21) } : {}),
    Line: [{ Amount: money(p.amount), LinkedTxn: [{ TxnId: qboInvoiceId, TxnType: 'Invoice' }] }],
  }
}

/** Query-string safe literal for a QuickBooks query (single quotes escaped with a backslash). */
export const qboQuote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** Webhook signature: base64(HMAC-SHA256(rawBody, verifierToken)) in the `intuit-signature` header, compared in constant time. */
export async function verifyWebhook(rawBody: string, signature: string | null, verifierToken: string): Promise<boolean> {
  if (!signature || !verifierToken) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(verifierToken), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)))
  const expected = btoa(String.fromCharCode(...mac))
  if (expected.length !== signature.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
  return diff === 0
}
