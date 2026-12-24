// FMCSA adapter tests. FIXTURES ARE SYNTHETIC: built from the element names on the QCMobile "API Elements" page. The response envelope
// ({content: ...}) is an assumption the adapter tolerates; no test touches the network. Replace with a real recorded response once a webKey exists.
import test from 'node:test'
import assert from 'node:assert/strict'
import { extractCarrier, lookupFmcsa, mapCarrier, normaliseNumber } from '../../supabase/functions/_shared/integrations/fmcsa.ts'
import { ProviderError } from '../../supabase/functions/_shared/integrations/http.ts'

const carrierRaw = { dotNumber: 1234567, mcNumber: 7654321, legalName: 'ACME HAULING LLC', dbaName: '', allowToOperate: 'Y', outOfService: 'N', complaintCount: 3, phyStreet: '1 Main St', phyCity: 'Dallas', phyState: 'TX', phyZip: '75001', phyCountry: 'US', telephone: '5551230000' }
const res = (status, body) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body) })
const sleep = async () => {}

test('normaliseNumber accepts prefixes and rejects junk', () => {
  assert.equal(normaliseNumber('MC-123456'), '123456'); assert.equal(normaliseNumber(' mc 0012 '), '12'); assert.equal(normaliseNumber('USDOT 99'), '99')
  assert.equal(normaliseNumber('12a'), null); assert.equal(normaliseNumber(''), null); assert.equal(normaliseNumber('12345678901'), null); assert.equal(normaliseNumber("1; drop table"), null)
})
test('extractCarrier tolerates the plausible envelopes and refuses unknown ones', () => {
  assert.equal(extractCarrier({ content: { carrier: carrierRaw } }), carrierRaw)
  assert.equal(extractCarrier({ content: [{ carrier: carrierRaw }] }), carrierRaw)
  assert.equal(extractCarrier({ carrier: carrierRaw }), carrierRaw)
  assert.equal(extractCarrier({ something: 'else' }), null)
})
test('mapCarrier maps only documented elements and normalises values', () => {
  const c = mapCarrier(carrierRaw)
  assert.equal(c.legal_name, 'ACME HAULING LLC'); assert.equal(c.dba_name, null); assert.equal(c.allowed_to_operate, 'Y'); assert.equal(c.out_of_service, 'N'); assert.equal(c.complaint_count, 3); assert.equal(c.dot_number, '1234567')
  assert.equal(mapCarrier({ allowToOperate: 'maybe' }).allowed_to_operate, null)                       // unrecognised value is not stored as a fact
  assert.equal(mapCarrier({ allowedToOperate: 'N' }).allowed_to_operate, 'N')                          // alternative spelling accepted
})
test('lookup by MC calls the docket-number endpoint, then the authority endpoint, with the key only as a query parameter', async () => {
  const urls = []
  const fetchImpl = async (u) => { urls.push(u); return u.includes('/authority') ? res(200, { content: [{ x: 'raw' }] }) : res(200, { content: [{ carrier: carrierRaw }] }) }
  const r = await lookupFmcsa('KEY123', { kind: 'mc', value: '7654321' }, { fetchImpl, sleep })
  assert.equal(r.outcome, 'found'); assert.deepEqual(r.authorityRaw, { content: [{ x: 'raw' }] })
  assert.ok(urls[0].startsWith('https://mobile.fmcsa.dot.gov/qc/services/carriers/docket-number/7654321/?webKey=KEY123'))
  assert.ok(urls[1].startsWith('https://mobile.fmcsa.dot.gov/qc/services/carriers/1234567/authority?webKey=KEY123'))
})
test('404 and empty content are "not found"; unrecognised shape is an error, not a guess', async () => {
  assert.deepEqual(await lookupFmcsa('K', { kind: 'usdot', value: '1' }, { fetchImpl: async () => res(404, {}), sleep }), { outcome: 'not_found' })
  assert.deepEqual(await lookupFmcsa('K', { kind: 'usdot', value: '1' }, { fetchImpl: async () => res(200, { content: [] }), sleep }), { outcome: 'not_found' })
  await assert.rejects(() => lookupFmcsa('K', { kind: 'usdot', value: '1' }, { fetchImpl: async () => res(200, { weird: true }), sleep }), /not recognised/)
})
test('401 names the key problem without echoing the key; 500 is retried then surfaces as retryable', async () => {
  await assert.rejects(() => lookupFmcsa('TOPSECRET', { kind: 'usdot', value: '1' }, { fetchImpl: async () => res(401, {}), sleep }), (e) => e instanceof ProviderError && e.status === 401 && !e.message.includes('TOPSECRET'))
  let n = 0
  await assert.rejects(() => lookupFmcsa('K', { kind: 'usdot', value: '1' }, { fetchImpl: async () => { n++; return res(500, {}) }, sleep }), (e) => e instanceof ProviderError)
  assert.equal(n, 1 + 2 * 0 + 2)   // first attempt + 2 retries
})
test('authority endpoint failure is partial, not fatal', async () => {
  const fetchImpl = async (u) => (u.includes('/authority') ? res(500, {}) : res(200, { content: { carrier: carrierRaw } }))
  const r = await lookupFmcsa('K', { kind: 'usdot', value: '1234567' }, { fetchImpl, sleep })
  assert.equal(r.outcome, 'found'); assert.equal(r.authorityRaw, null); assert.match(r.authorityError, /500/)
})
test('missing key is refused before any call', async () => {
  await assert.rejects(() => lookupFmcsa('', { kind: 'mc', value: '1' }, { fetchImpl: async () => { throw new Error('should not be called') } }), /not configured/)
})
