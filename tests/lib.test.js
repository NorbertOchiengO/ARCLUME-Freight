import test from 'node:test'
import assert from 'node:assert/strict'
import { haversine, distanceToPolyline, validCoord, navigationUrl } from '../src/lib/geo.js'
import { addDaysISO, fmtDuration, fmtMoney, toCSV, titleCase } from '../src/lib/format.js'

test('haversine: London to Manchester is roughly 260 km', () => {
  const d = haversine({ lat: 51.5074, lng: -0.1278 }, { lat: 53.4808, lng: -2.2426 }) / 1000
  assert.ok(d > 250 && d < 270, `got ${d}`)
})
test('haversine: identical points are zero', () => assert.equal(haversine({ lat: 1, lng: 1 }, { lat: 1, lng: 1 }), 0))
test('distanceToPolyline: a point on the line is ~0 m away', () => {
  const line = [[51, 0], [51, 1]]
  assert.ok(distanceToPolyline({ lat: 51, lng: 0.5 }, line) < 5)
})
test('validCoord rejects out-of-range values', () => {
  assert.equal(validCoord(91, 0), false); assert.equal(validCoord(0, 181), false); assert.equal(validCoord(51.5, -0.1), true)
})
test('navigationUrl builds a directions link', () => assert.match(navigationUrl({ lat: 1.5, lng: 2.5 }), /destination=1\.5,2\.5/))
test('addDaysISO crosses month boundaries', () => { assert.equal(addDaysISO('2026-01-31', 1), '2026-02-01'); assert.equal(addDaysISO('2026-03-01', -1), '2026-02-28') })
test('fmtDuration', () => { assert.match(fmtDuration(135), /2/); assert.match(fmtDuration(135), /15/) })
test('fmtMoney formats currency', () => assert.match(fmtMoney(1234.5), /1,234\.50/))
test('toCSV escapes commas, quotes and newlines', () => {
  const csv = toCSV([{ a: 'x,y', b: 'say "hi"', c: 'l1\nl2' }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }])
  assert.equal(csv.split('\n')[0], 'A,B,C')
  assert.ok(csv.includes('"x,y"') && csv.includes('"say ""hi"""') && csv.includes('"l1\nl2"'))
})
test('titleCase', () => assert.equal(titleCase('partially_paid'), 'Partially Paid'))
