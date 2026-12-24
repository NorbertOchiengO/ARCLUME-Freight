import test from 'node:test'
import assert from 'node:assert/strict'
import { cell, invoicesCsv, paymentsCsv, toCsv } from '../src/lib/accountingCsv.js'

test('cells are quoted when needed and formula starters are defused', () => {
  assert.equal(cell('a,b'), '"a,b"'); assert.equal(cell('say "hi"'), '"say ""hi"""'); assert.equal(cell('line1\nline2'), '"line1\nline2"')
  assert.equal(cell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"'); assert.equal(cell('@cmd'), "'@cmd"); assert.equal(cell('+1'), "'+1"); assert.equal(cell('-5'), "'-5")
  assert.equal(cell(-5), '-5')          // real negative numbers stay numbers
  assert.equal(cell(null), ''); assert.equal(cell(undefined), '')
})
test('one row per invoice line with totals repeated, 2-decimal money, BOM and CRLF', () => {
  const csv = invoicesCsv([{ reference: 'ARF-INV-1', status: 'issued', customer: { name: 'Acme, Ltd', customer_code: 'CUS-1' }, issue_date: '2026-12-01', due_date: '2026-12-31', currency: 'KES', subtotal: 100, vat_amount: 16, total: 116, amount_paid: 0,
    items: [{ description: 'Freight', quantity: 2, unit_price: 50, line_total: 100, tax_code: 'standard', tax_rate: 16 }, { description: 'Fuel levy', quantity: 1, unit_price: 0, line_total: 0, tax_code: 'exempt', tax_rate: 0 }] }])
  assert.ok(csv.startsWith('\uFEFFInvoice no,')); const lines = csv.trim().split('\r\n'); assert.equal(lines.length, 3)
  assert.equal(lines[1], 'ARF-INV-1,issued,"Acme, Ltd",CUS-1,2026-12-01,2026-12-31,KES,1,Freight,2,50.00,100.00,standard,16,16.00,100.00,16.00,116.00,0.00')
  assert.match(lines[2], /,2,Fuel levy,1,0\.00,0\.00,exempt,0,0\.00,/)
})
test('an invoice without items still exports one row; payments export with their invoice', () => {
  assert.equal(invoicesCsv([{ reference: 'X', status: 'void', total: 5 }]).trim().split('\r\n').length, 2)
  assert.match(paymentsCsv([{ reference: 'M1', invoice: { reference: 'ARF-INV-1', customer: { name: 'Acme' } }, paid_on: '2026-12-05', amount: 116, method: 'mpesa', note: null }]), /M1,ARF-INV-1,Acme,2026-12-05,116\.00,mpesa,/)
  assert.equal(toCsv(['a'], []).trim(), '\uFEFFa'.trim())
})
