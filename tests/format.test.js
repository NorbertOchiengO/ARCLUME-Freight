import test from 'node:test'
import assert from 'node:assert/strict'
import { fmtKg, fmtKm, fmtMoney, fmtNumber } from '../src/lib/format.js'
import { getRegion, regionFeature, setRegion, taxLabel } from '../src/lib/region.js'

const KE = { code: 'KE', locale: 'en-KE', currency_code: 'KES', distance_unit: 'km', weight_unit: 'kg', tax_label: 'VAT', features: { etims: true } }
const US = { code: 'US', locale: 'en-US', currency_code: 'USD', distance_unit: 'mi', weight_unit: 'lb', tax_label: 'Sales tax', features: { hos: true } }
const GB = { code: 'GB', locale: 'en-GB', currency_code: 'GBP', distance_unit: 'km', weight_unit: 'kg', tax_label: 'VAT', features: {} }

test('no region loaded: no currency symbol is invented, units are metric', () => {
  setRegion(null)
  assert.equal(getRegion(), null)
  assert.doesNotMatch(fmtMoney(1234.5), /[£$]|GBP|USD|KES|KSh/i)
  assert.match(fmtKm(10), /10(\.0)? km$/)
  assert.match(fmtKg(10), /10(\.0)? kg$/)
  assert.equal(taxLabel(), 'Tax')
})
test('US region: dollars, miles, pounds', () => {
  setRegion(US)
  assert.match(fmtMoney(1200), /^\$1,200\.00$/)
  assert.match(fmtKm(965.61), /^600(\.0)? mi$/)
  assert.match(fmtKg(36287.39), /^80,000(\.0)? lb$/)
  assert.equal(taxLabel(), 'Sales tax')
  assert.ok(regionFeature('hos'))
  assert.ok(!regionFeature('etims'))
})
test('GB region: pounds sterling', () => {
  setRegion(GB)
  assert.match(fmtMoney(1234.5), /^£1,234\.50$/)
  assert.match(fmtKm(10), /km$/)
})
test('KE region: Kenyan shillings (symbol spelling depends on the ICU data; the code must be KES-derived)', () => {
  setRegion(KE)
  assert.match(fmtMoney(1160), /(KSh|Ksh|KES)\s?1,160\.00$/)
  assert.ok(regionFeature('etims'))
})
test('an invoice keeps the currency it was issued in even if the region changes', () => {
  setRegion(US)
  assert.match(fmtMoney(10, 'GBP'), /^£10\.00$/)
})
test('switching the region changes the output with no other state', () => {
  setRegion(US); const a = fmtKm(100)
  setRegion(GB); const b = fmtKm(100)
  assert.notEqual(a, b)
  setRegion(null)
})
test('fmtNumber follows the region locale', () => {
  setRegion({ ...US, locale: 'de-DE' })
  assert.equal(fmtNumber(1234.5, 1), '1.234,5')
  setRegion(null)
})
