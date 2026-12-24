// CSV export for organisations that do not use (or have not connected) an accounting integration. Two files: invoice lines and payments.
// Pure functions. Cells that begin with = + - @ (or tab/CR) are prefixed with an apostrophe so a spreadsheet never runs them as a formula.

const FORMULA = /^[=+\-@\t\r]/
export function cell(v) {
  if (v === null || v === undefined) return ''
  let s = typeof v === 'number' ? String(v) : String(v)
  if (typeof v !== 'number' && FORMULA.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const toCsv = (header, rows) => `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
const money = (n) => (n === null || n === undefined ? '' : Number(n).toFixed(2))

export const INVOICE_HEADER = ['Invoice no', 'Status', 'Customer', 'Customer code', 'Invoice date', 'Due date', 'Currency', 'Line', 'Description', 'Quantity', 'Unit price', 'Line amount', 'Tax code', 'Tax rate %', 'Line tax', 'Invoice subtotal', 'Invoice tax', 'Invoice total', 'Amount paid']

/** invoices: rows with nested `items` and `customer`. Void invoices are exported with status "void" and their amounts so the books can reverse them. */
export function invoicesCsv(invoices) {
  const rows = []
  for (const inv of invoices) {
    const items = inv.items?.length ? inv.items : [null]
    items.forEach((it, i) => rows.push([
      inv.reference, inv.status, inv.customer?.name, inv.customer?.customer_code, inv.issue_date, inv.due_date, inv.currency,
      it ? i + 1 : '', it?.description, it?.quantity, it ? money(it.unit_price) : '', it ? money(it.line_total) : '', it?.tax_code, it?.tax_rate,
      it && it.tax_rate !== null && it.tax_rate !== undefined ? money((Number(it.line_total) * Number(it.tax_rate)) / 100) : '',
      money(inv.subtotal), money(inv.vat_amount), money(inv.total), money(inv.amount_paid),
    ]))
  }
  return toCsv(INVOICE_HEADER, rows)
}

export const PAYMENT_HEADER = ['Payment reference', 'Invoice no', 'Customer', 'Paid on', 'Amount', 'Method', 'Note']
export const paymentsCsv = (payments) => toCsv(PAYMENT_HEADER, payments.map((p) => [p.reference, p.invoice?.reference, p.invoice?.customer?.name, p.paid_on, money(p.amount), p.method, p.note]))
