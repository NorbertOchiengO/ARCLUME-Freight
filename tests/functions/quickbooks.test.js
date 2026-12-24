// QuickBooks adapter tests. No network; fixtures are synthetic and shaped from Intuit's docs. Live behaviour is NOT verified here.
import test from 'node:test'
import assert from 'node:assert/strict'
import { authorizeUrl, customerPayload, exchangeCode, faultOf, invoicePayload, MappingError, needsRefresh, paymentPayload, qbo, qboQuote, refreshTokens, verifyWebhook, mustOk } from '../../supabase/functions/_shared/integrations/quickbooks.ts'
import { ProviderError } from '../../supabase/functions/_shared/integrations/http.ts'

const res = (status, body) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body) })
const sleep = async () => {}
const NOW = new Date('2026-12-24T10:00:00Z')

test('authorize URL carries the documented parameters and nothing secret', () => {
  const u = new URL(authorizeUrl({ clientId: 'CID', redirectUri: 'https://x.supabase.co/functions/v1/qbo-callback', state: 'S'.repeat(40) }))
  assert.equal(u.origin + u.pathname, 'https://appcenter.intuit.com/connect/oauth2')
  assert.equal(u.searchParams.get('scope'), 'com.intuit.quickbooks.accounting'); assert.equal(u.searchParams.get('response_type'), 'code'); assert.equal(u.searchParams.get('client_id'), 'CID')
  assert.ok(![...u.searchParams.keys()].some((k) => /secret/i.test(k)))
})
test('code exchange: Basic auth, form body, expiry computed from expires_in', async () => {
  let seen
  const fetchImpl = async (url, o) => { seen = { url, o }; return res(200, { access_token: 'A', refresh_token: 'R', expires_in: 3600, x_refresh_token_expires_in: 8726400 }) }
  const t = await exchangeCode('CID', 'SEC', 'CODE', 'https://cb', { fetchImpl, sleep }, NOW)
  assert.equal(seen.url, 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer')
  assert.equal(seen.o.headers.Authorization, 'Basic ' + Buffer.from('CID:SEC').toString('base64'))
  assert.equal(seen.o.body, 'grant_type=authorization_code&code=CODE&redirect_uri=https%3A%2F%2Fcb')
  assert.equal(t.expires_at, '2026-12-24T11:00:00.000Z'); assert.ok(t.refresh_expires_at.startsWith('2027-04-04'))
})
test('refresh returns the NEW refresh token; a refusal asks for reconnect and leaks nothing', async () => {
  const t = await refreshTokens('C', 'S', 'OLD', { fetchImpl: async () => res(200, { access_token: 'A2', refresh_token: 'R2', expires_in: 3600 }), sleep }, NOW)
  assert.equal(t.refresh_token, 'R2')
  await assert.rejects(() => refreshTokens('C', 'S', 'OLD-SECRET', { fetchImpl: async () => res(400, { error: 'invalid_grant' }), sleep }), (e) => e instanceof ProviderError && /reconnect/.test(e.message) && !e.message.includes('OLD-SECRET'))
  await assert.rejects(() => refreshTokens('C', 'S', 'R', { fetchImpl: async () => res(200, {}), sleep }), /did not return tokens/)
})
test('needsRefresh uses a safety margin', () => {
  assert.equal(needsRefresh({ expires_at: '2026-12-24T10:01:00Z' }, NOW), true); assert.equal(needsRefresh({ expires_at: '2026-12-24T10:30:00Z' }, NOW), false)
})
test('API calls: bearer token, realm in path, minor version, sandbox vs production host; 401 and 429 are classified', async () => {
  let url, hdr
  const ok = async (u, o) => { url = u; hdr = o.headers; return res(200, {}) }
  await qbo({ realmId: '123', environment: 'sandbox', accessToken: 'TOK', fetchImpl: ok, sleep }, 'POST', '/invoice', { a: 1 })
  assert.equal(url, 'https://sandbox-quickbooks.api.intuit.com/v3/company/123/invoice?minorversion=75'); assert.equal(hdr.Authorization, 'Bearer TOK')
  await qbo({ realmId: '123', environment: 'production', accessToken: 'T', fetchImpl: ok, sleep }, 'GET', '/query?query=x')
  assert.equal(url, 'https://quickbooks.api.intuit.com/v3/company/123/query?query=x&minorversion=75')
  await assert.rejects(() => qbo({ realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl: async () => res(401, {}), sleep }, 'GET', '/x'), (e) => e.status === 401 && !e.retryable)
  await assert.rejects(() => qbo({ realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl: async () => res(429, {}), sleep }, 'GET', '/x'), (e) => e.status === 429)
})
test('fault text is extracted and capped; mustOk throws a ProviderError with it', () => {
  const j = { Fault: { Error: [{ code: '6000', Message: 'Business Validation Error', Detail: 'x'.repeat(500) }] } }
  assert.equal(faultOf(j).code, '6000'); assert.ok(faultOf(j).message.length <= 300)
  assert.throws(() => mustOk({ ok: false, status: 400, json: j }, 'invoice'), (e) => e instanceof ProviderError && /invoice/.test(e.message) && /6000/.test(e.message))
  assert.equal(faultOf({}), null)
})
test('customer payload: unique DisplayName with the ARCLUME code, optional fields only when present', () => {
  const p = customerPayload({ name: 'Acme Ltd', customer_code: 'CUS-0001', email: 'a@b.co', phone: '', address: null })
  assert.equal(p.DisplayName, 'Acme Ltd (CUS-0001)'); assert.deepEqual(p.PrimaryEmailAddr, { Address: 'a@b.co' }); assert.equal('PrimaryPhone' in p, false); assert.equal('BillAddr' in p, false)
})
const inv = { reference: 'ARF-INV-2026-0001', issue_date: '2026-12-01', due_date: '2026-12-31', total: 116, subtotal: 100, vat_amount: 16 }
test('invoice payload: item, qty/price when consistent, mapped tax code, TaxExcluded flag', () => {
  const p = invoicePayload(inv, [{ description: 'Freight', quantity: 2, unit_price: 50, line_total: 100, tax_code: 'standard', tax_rate: 16 }], '77', { item_id: '9', tax_map: { standard: '5' } })
  assert.equal(p.DocNumber, inv.reference); assert.equal(p.CustomerRef.value, '77'); assert.equal(p.GlobalTaxCalculation, 'TaxExcluded')
  assert.deepEqual(p.Line[0].SalesItemLineDetail, { ItemRef: { value: '9' }, Qty: 2, UnitPrice: 50, TaxCodeRef: { value: '5' } }); assert.equal(p.Line[0].Amount, 100)
})
test('invoice payload refuses to guess: no item, unmapped tax, long number, no lines', () => {
  const line = { description: 'F', quantity: 1, unit_price: 100, line_total: 100, tax_code: 'standard', tax_rate: 16 }
  assert.throws(() => invoicePayload(inv, [line], '1', { tax_map: { standard: '5' } }), (e) => e instanceof MappingError && /service item/.test(e.message))
  assert.throws(() => invoicePayload(inv, [line], '1', { item_id: '9', tax_map: {} }), /not mapped/)
  assert.throws(() => invoicePayload({ ...inv, reference: 'X'.repeat(22) }, [{ ...line, tax_rate: 0 }], '1', { item_id: '9' }), /21 characters/)
  assert.throws(() => invoicePayload(inv, [], '1', { item_id: '9' }), /no lines/)
})
test('zero-tax lines need no mapping and send only Amount when qty x price does not match', () => {
  const p = invoicePayload(inv, [{ description: 'F', quantity: 3, unit_price: 33.33, line_total: 100, tax_code: null, tax_rate: 0 }], '1', { item_id: '9' })
  assert.deepEqual(p.Line[0].SalesItemLineDetail, { ItemRef: { value: '9' } }); assert.equal('GlobalTaxCalculation' in p, false)
})
test('payment payload links to the invoice', () => {
  const p = paymentPayload({ amount: 50.005, paid_on: '2026-12-05', reference: 'MPESA-1' }, '77', '1001')
  assert.deepEqual(p.Line[0].LinkedTxn, [{ TxnId: '1001', TxnType: 'Invoice' }]); assert.equal(p.TotalAmt, 50.01); assert.equal(p.PaymentRefNum, 'MPESA-1')
})
test('query literal escaping', () => { assert.equal(qboQuote("O'Brien \\ Co"), "'O\\'Brien \\\\ Co'") })
test('webhook signature: valid, tampered body, wrong token, missing header', async () => {
  const { createHmac } = await import('node:crypto')
  const body = '{"eventNotifications":[]}'; const sig = createHmac('sha256', 'verifier').update(body).digest('base64')
  assert.equal(await verifyWebhook(body, sig, 'verifier'), true); assert.equal(await verifyWebhook(body + ' ', sig, 'verifier'), false)
  assert.equal(await verifyWebhook(body, sig, 'other'), false); assert.equal(await verifyWebhook(body, null, 'verifier'), false)
})
