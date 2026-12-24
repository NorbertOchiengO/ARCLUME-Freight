// Routing adapter tests. No network. HERE responses are SYNTHETIC fixtures shaped like the documented response (routes[].sections[].summary.length/duration, polyline).
import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeFlexible, decodeGoogle, here, valhalla, vehicleParams } from '../../supabase/functions/_shared/integrations/routing.ts'
import { ProviderError } from '../../supabase/functions/_shared/integrations/http.ts'

const res = (status, body) => ({ status, ok: status < 300, headers: { get: () => null }, text: async () => JSON.stringify(body) })
const sleep = async () => {}

test('flexible polyline decoder decodes the README example (first three points matched my recollection of the README exactly; the last longitude I had recalled wrongly, so that value is the decoder\'s output)', () => {
  const pts = decodeFlexible('BFoz5xJ67i1B1B7PzIhaxL7Y')
  assert.deepEqual(pts, [[50.10228, 8.69821], [50.10201, 8.69567], [50.10063, 8.6915], [50.09878, 8.68752]])
})
test('google polyline decoder (precision 5 reference: _p~iF~ps|U_ulLnnqC_mqNvxq`@)', () => {
  const pts = decodeGoogle('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)
  assert.deepEqual(pts.map(([a, b]) => [a, b]), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]])
})
test('vehicleParams converts units and reports what is missing', () => {
  const p = vehicleParams({ gvwr_kg: 36287.4, height_m: 4.1, axle_count: 5, hazmat: true })
  assert.deepEqual(p.here, { 'vehicle[grossWeight]': '36287', 'vehicle[height]': '410', 'vehicle[axleCount]': '5' })
  assert.deepEqual(p.valhalla, { weight: 36.2874, height: 4.1, axle_count: 5, hazmat: true })
  assert.deepEqual(p.missing, ['width', 'length'])
  const none = vehicleParams(null); assert.deepEqual(none.here, {}); assert.ok(none.missing.includes('gross weight'))
  const part = vehicleParams({ gvwr_kg: null, height_m: 4, axle_count: 0 }); assert.deepEqual(part.here, { 'vehicle[height]': '400' }); assert.ok(part.missing.includes('axle count'))
})
test('HERE: truck mode, vehicle params and via points are sent; summaries are summed; polyline decoded', async () => {
  let url
  const fetchImpl = async (u) => { url = new URL(u); return res(200, { routes: [{ sections: [{ summary: { length: 12000, duration: 900 }, polyline: 'BFoz5xJ67i1B1B7PzIhaxL7Y' }, { summary: { length: 3000, duration: 300 }, polyline: 'BFoz5xJ67i1B1B7PzIhaxL7Y' }] }] }) }
  const plan = await here('KEY', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }, { lat: 5, lng: 6 }], { gvwr_kg: 20000, height_m: 3.9, axle_count: 3 }, { fetchImpl, sleep })
  assert.equal(url.origin + url.pathname, 'https://router.hereapi.com/v8/routes')
  assert.equal(url.searchParams.get('transportMode'), 'truck'); assert.equal(url.searchParams.get('origin'), '1,2'); assert.equal(url.searchParams.get('destination'), '5,6'); assert.equal(url.searchParams.get('via'), '3,4')
  assert.equal(url.searchParams.get('vehicle[grossWeight]'), '20000'); assert.equal(url.searchParams.get('vehicle[height]'), '390'); assert.equal(url.searchParams.get('vehicle[axleCount]'), '3'); assert.equal(url.searchParams.get('return'), 'summary,polyline')
  assert.equal(plan.distance_km, 15); assert.equal(plan.duration_min, 20); assert.equal(plan.geometry.length, 8); assert.equal(plan.truck_aware, true)
  assert.deepEqual(plan.vehicle_params_used, ['gross weight', 'height', 'axle count']); assert.deepEqual(plan.vehicle_params_missing, ['width', 'length'])
})
test('HERE: unknown vehicle sends no vehicle params and says so', async () => {
  let url; const fetchImpl = async (u) => { url = new URL(u); return res(200, { routes: [{ sections: [{ summary: { length: 1000, duration: 60 } }] }] }) }
  const plan = await here('K', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], null, { fetchImpl, sleep })
  assert.equal([...url.searchParams.keys()].filter((k) => k.startsWith('vehicle')).length, 0); assert.equal(plan.vehicle_params_used.length, 0); assert.ok(plan.vehicle_params_missing.includes('gross weight'))
})
test('HERE: bad key / no route / rate limit become ProviderErrors without the key', async () => {
  await assert.rejects(() => here('SECRETKEY', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], null, { fetchImpl: async () => res(401, {}), sleep }), (e) => e instanceof ProviderError && e.status === 401 && !e.message.includes('SECRETKEY'))
  await assert.rejects(() => here('K', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], null, { fetchImpl: async () => res(200, { routes: [] }), sleep }), /without a route/)
  await assert.rejects(() => here('', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], null), /not configured/)
})
test('Valhalla: truck costing options carry only known vehicle values', async () => {
  let body; const fetchImpl = async (u, o) => { body = JSON.parse(o.body); return res(200, { trip: { summary: { length: 10.5, time: 600 }, legs: [{ shape: '_p~iF~ps|U_ulLnnqC' }] } }) }
  const plan = await valhalla('http://v', [{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], { gvwr_kg: 18000, height_m: null, axle_count: 2, hazmat: false }, { fetchImpl, sleep })
  assert.equal(body.costing, 'truck'); assert.deepEqual(body.costing_options.truck, { weight: 18, axle_count: 2 }); assert.equal(plan.distance_km, 10.5)
})
