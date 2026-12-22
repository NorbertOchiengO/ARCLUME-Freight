// Written for `npm test` (node --test). Pure functions only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { KG_PER_LB, KM_PER_MILE, displayToKg, displayToKm, kgToDisplay, kmToDisplay, roundTo } from '../src/lib/units.js'

test('metric regions are the identity', () => {
  assert.equal(kmToDisplay(123.45, 'km'), 123.5)
  assert.equal(kmToDisplay(123.45, 'km', 2), 123.45)
  assert.equal(kgToDisplay(1000, 'kg'), 1000)
  assert.equal(displayToKm('42.5', 'km'), 42.5)
  assert.equal(displayToKg(18000, 'kg'), 18000)
})
test('known conversions', () => {
  assert.equal(kmToDisplay(KM_PER_MILE, 'mi', 3), 1)
  assert.equal(kmToDisplay(160.9344, 'mi', 1), 100)
  assert.equal(kgToDisplay(KG_PER_LB * 2000, 'lb', 1), 2000)
  assert.equal(displayToKm(600, 'mi'), 965.61)       // 600 mi -> 965.6064 km, stored at 2 dp
  assert.equal(displayToKg(80000, 'lb'), 36287.39)   // 80,000 lb -> 36287.3896 kg
  assert.equal(kmToDisplay(965.61, 'mi', 1), 600)
})
test('rounding is half away from zero at the requested precision', () => {
  assert.equal(roundTo(1.005, 2), 1.01)
  assert.equal(roundTo(2.5, 0), 3)
  assert.equal(roundTo(-1.25, 1), -1.2)
})
test('empty and invalid input gives null, never NaN or 0', () => {
  for (const v of [null, undefined, '', 'abc']) {
    assert.equal(kmToDisplay(v, 'mi'), null)
    assert.equal(displayToKm(v, 'mi'), null)
    assert.equal(kgToDisplay(v, 'lb'), null)
    assert.equal(displayToKg(v, 'lb'), null)
  }
  assert.equal(displayToKm(0, 'mi'), 0)
})
test('an unknown unit falls back to metric', () => {
  assert.equal(kmToDisplay(10, 'furlong'), 10)
  assert.equal(displayToKg(10, 'stone'), 10)
})
test('round trip: a value typed in miles / pounds (1 dp) survives storage at 2 dp', () => {
  for (let i = 0; i <= 5000; i++) {
    const mi = i / 10
    assert.equal(kmToDisplay(displayToKm(mi, 'mi'), 'mi', 1), mi, `miles ${mi}`)
  }
  for (let i = 0; i <= 5000; i++) {
    const lb = i / 10
    assert.equal(kgToDisplay(displayToKg(lb, 'lb'), 'lb', 1), lb, `pounds ${lb}`)
  }
})
test('round trip: stored km / kg shown in miles / pounds and typed back change by under one display step', () => {
  for (const km of [0.5, 1, 12.34, 99.99, 1234.56, 40000]) {
    const back = displayToKm(kmToDisplay(km, 'mi', 1), 'mi')
    assert.ok(Math.abs(back - km) <= 0.05 * KM_PER_MILE + 0.005, `${km} -> ${back}`)
  }
  for (const kg of [0.5, 1, 12.34, 18000, 36287.39]) {
    const back = displayToKg(kgToDisplay(kg, 'lb', 1), 'lb')
    assert.ok(Math.abs(back - kg) <= 0.05 * KG_PER_LB + 0.005, `${kg} -> ${back}`)
  }
})
