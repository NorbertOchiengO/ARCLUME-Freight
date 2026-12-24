// Orchestration test for the QuickBooks push using an in-memory fake of the Supabase client and a scripted QuickBooks. No network, no database.
import test from 'node:test'
import assert from 'node:assert/strict'
import { pushPending } from '../../supabase/functions/_shared/integrations/qbo-sync.ts'

function fakeDb(tables) {
  const q = (name) => {
    const st = { filters: [], ins: [], single: false }
    const rows = () => tables[name].filter((r) => st.filters.every((f) => f(r)))
    const api = {
      select: () => api, order: () => api, limit: () => api,
      eq: (c, v) => { st.filters.push((r) => r[c] === v); return api },
      in: (c, vs) => { st.filters.push((r) => vs.includes(r[c])); return api },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res, rej) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
      upsert: async (row, { onConflict }) => {
        const keys = onConflict.split(',')
        const hit = tables[name].find((r) => keys.every((k) => r[k] === row[k]))
        if (hit) Object.assign(hit, row); else tables[name].push({ id: `${name}-${tables[name].length + 1}`, attempts: 0, next_attempt_at: new Date(0).toISOString(), ...row })
        return { error: null }
      },
    }
    return api
  }
  return { from: q }
}
const mk = () => ({
  customers: [{ id: 'c1', org_id: 'o1', name: 'Acme', customer_code: 'CUS-1', email: null, phone: null, address: null, contact_name: null }, { id: 'cX', org_id: 'o2', name: 'Other org', customer_code: 'CUS-9' }],
  invoices: [
    { id: 'i1', org_id: 'o1', reference: 'ARF-INV-1', customer_id: 'c1', issue_date: '2026-12-01', due_date: null, total: 116, subtotal: 100, vat_amount: 16, status: 'issued' },
    { id: 'i2', org_id: 'o1', reference: 'ARF-INV-2', customer_id: 'c1', issue_date: '2026-12-02', due_date: null, total: 50, subtotal: 50, vat_amount: 0, status: 'draft' },
    { id: 'iX', org_id: 'o2', reference: 'OTHER-1', customer_id: 'cX', issue_date: '2026-12-02', due_date: null, total: 10, subtotal: 10, vat_amount: 0, status: 'issued' },
  ],
  invoice_items: [
    { org_id: 'o1', invoice_id: 'i1', description: 'Freight', quantity: 1, unit_price: 100, line_total: 100, tax_code: 'standard', tax_rate: 16, sort_order: 1 },
    { org_id: 'o2', invoice_id: 'iX', description: 'x', quantity: 1, unit_price: 10, line_total: 10, tax_code: null, tax_rate: 0, sort_order: 1 },
  ],
  payments: [{ id: 'p1', org_id: 'o1', invoice_id: 'i1', amount: 116, paid_on: '2026-12-05', reference: 'REF1' }],
  accounting_links: [],
})
const res = (status, body, headers = {}) => ({ status, ok: status < 300, headers: { get: (k) => headers[k] ?? null }, text: async () => JSON.stringify(body) })
const sleep = async () => {}
const cfg = { item_id: '9', tax_map: { standard: '5' } }

test('pushes customer, invoice, then payment; links are recorded; other orgs and drafts are untouched', async () => {
  const t = mk(); const calls = []
  const fetchImpl = async (u, o) => {
    calls.push(`${o.method} ${new URL(u).pathname.split('/').pop()}`)
    if (u.includes('/customer')) return res(200, { Customer: { Id: 'Q-C1', SyncToken: '0' } })
    if (u.includes('/invoice')) return res(200, { Invoice: { Id: 'Q-I1', SyncToken: '0', TotalAmt: 116 } })
    return res(200, { Payment: { Id: 'Q-P1', SyncToken: '0' } })
  }
  const stats = await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }, cfg)
  assert.deepEqual(calls, ['POST customer', 'POST invoice', 'POST payment']); assert.deepEqual([stats.customers, stats.invoices, stats.payments, stats.failed], [1, 1, 1, 0])
  assert.deepEqual(t.accounting_links.map((l) => [l.entity_type, l.local_id, l.status, l.external_id]).sort(), [['customer', 'c1', 'synced', 'Q-C1'], ['invoice', 'i1', 'synced', 'Q-I1'], ['payment', 'p1', 'synced', 'Q-P1']])
  assert.ok(t.accounting_links.every((l) => l.org_id === 'o1'))
})
test('a second run sends nothing (idempotent)', async () => {
  const t = mk(); let n = 0
  const fetchImpl = async (u) => { n++; return u.includes('/customer') ? res(200, { Customer: { Id: 'C', SyncToken: '0' } }) : u.includes('/invoice') ? res(200, { Invoice: { Id: 'I', SyncToken: '0', TotalAmt: 116 } }) : res(200, { Payment: { Id: 'P', SyncToken: '0' } }) }
  const ctx = { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }
  await pushPending(fakeDb(t), 'o1', ctx, cfg); const first = n
  await pushPending(fakeDb(t), 'o1', ctx, cfg); assert.equal(n, first)
})
test('total mismatch is stored as a mismatch with a readable warning, not as a success', async () => {
  const t = mk()
  const fetchImpl = async (u) => (u.includes('/customer') ? res(200, { Customer: { Id: 'C', SyncToken: '0' } }) : u.includes('/invoice') ? res(200, { Invoice: { Id: 'I', SyncToken: '0', TotalAmt: 110 } }) : res(200, { Payment: { Id: 'P', SyncToken: '0' } }))
  await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }, cfg)
  const l = t.accounting_links.find((x) => x.entity_type === 'invoice'); assert.equal(l.status, 'mismatch'); assert.match(l.last_error, /110\.00 differs from ARCLUME total 116\.00/)
})
test('missing mapping fails that invoice with a fix-it message, makes no invoice call, and does not retry forever', async () => {
  const t = mk(); const calls = []
  const fetchImpl = async (u, o) => { calls.push(`${o.method} ${new URL(u).pathname.split('/').pop()}`); return res(200, { Customer: { Id: 'C', SyncToken: '0' } }) }
  const stats = await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }, { item_id: '9', tax_map: {} })
  assert.equal(stats.failed, 1); assert.ok(!calls.includes('POST invoice'))
  const l = t.accounting_links.find((x) => x.entity_type === 'invoice'); assert.equal(l.status, 'failed'); assert.match(l.last_error, /not mapped/); assert.ok(new Date(l.next_attempt_at).getTime() > Date.now() + 365 * 86400_000)
})
test('a 500 is retried with backoff (next attempt in the future, attempts counted); a failed customer blocks its invoice', async () => {
  const t = mk()
  const fetchImpl = async () => res(500, { Fault: { Error: [{ Message: 'boom' }] } })
  await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep, }, cfg)
  const l = t.accounting_links.find((x) => x.entity_type === 'invoice'); assert.equal(l.status, 'failed'); assert.equal(l.attempts, 1)
  const wait = new Date(l.next_attempt_at).getTime() - Date.now(); assert.ok(wait > 4 * 60_000 && wait < 6 * 60_000)
  assert.equal(t.accounting_links.find((x) => x.entity_type === 'payment'), undefined)
})
test('429 stops the whole run; items not yet due are skipped on the next call', async () => {
  const t = mk(); let n = 0
  const fetchImpl = async () => { n++; return res(429, {}, { 'retry-after': '1' }) }
  const stats = await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }, cfg)
  assert.equal(stats.throttled, true)
  const before = n
  await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }, cfg)
  assert.equal(n, before)          // backoff window not over: no calls
})
test('duplicate customer name links to the existing QuickBooks customer', async () => {
  const t = mk(); const calls = []
  const fetchImpl = async (u, o) => {
    calls.push(`${o.method} ${decodeURIComponent(new URL(u).pathname.split('/').pop() + new URL(u).search).slice(0, 60)}`)
    if (o.method === 'POST' && u.includes('/customer')) return res(400, { Fault: { Error: [{ code: '6240', Message: 'Duplicate Name Exists Error' }] } })
    if (u.includes('/query')) return res(200, { QueryResponse: { Customer: [{ Id: 'Q-OLD', SyncToken: '3' }] } })
    if (u.includes('/invoice')) return res(200, { Invoice: { Id: 'I', SyncToken: '0', TotalAmt: 116 } })
    return res(200, { Payment: { Id: 'P', SyncToken: '0' } })
  }
  await pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl, sleep }, cfg)
  assert.equal(t.accounting_links.find((x) => x.entity_type === 'customer').external_id, 'Q-OLD')
})
test('a rejected token aborts the run instead of burning every item', async () => {
  const t = mk()
  await assert.rejects(() => pushPending(fakeDb(t), 'o1', { realmId: '1', environment: 'sandbox', accessToken: 'T', fetchImpl: async () => res(401, {}), sleep }, cfg), /rejected the access token/)
})
