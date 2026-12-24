import { from, rpc, unwrap, unwrapWithCount, clean, range, fromOrg } from '../supabase/helpers.js'

export async function listInvoices({ status, search, customerId, overdue, page = 1, pageSize = 25 } = {}) {
  let q = fromOrg('invoices').select('*, customers!invoices_customer_id_fkey(name, customer_code), shipments!invoices_shipment_id_fkey(reference)', { count: 'exact' }).order('created_at', { ascending: false })
  if (status) q = q.eq('status', status)
  if (customerId) q = q.eq('customer_id', customerId)
  if (search) q = q.ilike('reference', `%${search.trim()}%`)
  if (overdue) q = q.in('status', ['issued', 'partially_paid']).lt('due_date', new Date().toISOString().slice(0, 10))
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}
export const getInvoice = async (id) => {
  const inv = await unwrap(fromOrg('invoices').select('*, customers!invoices_customer_id_fkey(*), shipments!invoices_shipment_id_fkey(reference, id, origin_name, destination_name)').eq('id', id).single())
  const [items, payments, doc] = await Promise.all([
    unwrap(fromOrg('invoice_items').select('*').eq('invoice_id', id).order('sort_order')),
    unwrap(fromOrg('payments').select('*, profiles!recorded_by(full_name)').eq('invoice_id', id).order('paid_on')),
    unwrap(fromOrg('documents').select('id').eq('invoice_id', id).neq('status', 'void').maybeSingle()),
  ])
  return { ...inv, items, payments, document_id: doc?.id || null }
}
export const listRules = () => unwrap(fromOrg('invoice_approval_rules').select('*').order('invoice_type'))
export const saveRule = (r) => unwrap(fromOrg('invoice_approval_rules').upsert(clean({
  invoice_type: r.invoice_type, label: r.label, description: r.description, auto_issue: !!r.auto_issue,
  auto_issue_max_amount: r.auto_issue_max_amount === '' || r.auto_issue_max_amount == null ? null : Number(r.auto_issue_max_amount),
  requires_delivery_confirmation: !!r.requires_delivery_confirmation, approver_roles: r.approver_roles, is_active: r.is_active ?? true,
}), { onConflict: 'org_id,invoice_type' }).select().single())

export const createInvoice = ({ customerId, shipmentId, invoiceType, items, vatRate, notes }) =>
  rpc('create_invoice', { p_customer: customerId, p_shipment: shipmentId || null, p_invoice_type: invoiceType || null, p_items: items, p_vat_rate: vatRate ?? null, p_notes: notes || null })
export const saveInvoiceItems = async (invoiceId, items) => {
  await unwrap(fromOrg('invoice_items').delete().eq('invoice_id', invoiceId))
  if (items.length) await unwrap(fromOrg('invoice_items').insert(items.map((i, n) => ({ invoice_id: invoiceId, kind: i.kind || 'transport', description: i.description, quantity: Number(i.quantity || 1),
    weight_kg: i.weight_kg === '' || i.weight_kg == null ? null : Number(i.weight_kg), unit_price: Number(i.unit_price || 0), tax_code: i.tax_code || 'standard', sort_order: n }))))
}
export const updateInvoiceMeta = (id, v) => unwrap(fromOrg('invoices').update(clean({ vat_rate: v.vat_rate === '' ? undefined : Number(v.vat_rate), notes: v.notes, payment_instructions: v.payment_instructions })).eq('id', id).select().single())
export const recordEtims = (invoiceId, invoiceNo, qrData) => rpc('record_etims_data', { p_invoice: invoiceId, p_invoice_no: invoiceNo, p_qr_data: qrData })
export const submitInvoice = (id) => rpc('submit_invoice_for_approval', { p_id: id })
export const approveInvoice = (id, issue = true) => rpc('approve_invoice', { p_id: id, p_issue: issue })
export const issueInvoice = (id) => rpc('issue_invoice', { p_id: id })
export const voidInvoice = (id, reason) => rpc('void_invoice', { p_id: id, p_reason: reason })
export const recordPayment = (p) => rpc('record_payment', { p_invoice: p.invoiceId, p_amount: Number(p.amount), p_method: p.method, p_paid_on: p.paidOn || null, p_reference: p.reference || null, p_note: p.note || null })

// expenses
export const listExpenses = ({ status, vehicleId, driverId, from: f, to } = {}) => {
  let q = fromOrg('expenses').select('*, vehicles!expenses_vehicle_id_fkey(registration_number), drivers!expenses_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name)), shipments!expenses_shipment_id_fkey(reference)').order('expense_date', { ascending: false }).limit(500)
  if (status) q = q.eq('status', status)
  if (vehicleId) q = q.eq('vehicle_id', vehicleId)
  if (driverId) q = q.eq('driver_id', driverId)
  if (f) q = q.gte('expense_date', f)
  if (to) q = q.lte('expense_date', to)
  return unwrap(q)
}
export const reviewExpense = (id, status, note) => rpc('review_expense', { p_id: id, p_status: status, p_note: note || null })
export const createStaffExpense = (e) => unwrap(fromOrg('expenses').insert(clean({ vehicle_id: e.vehicle_id, driver_id: e.driver_id, shipment_id: e.shipment_id, category: e.category, amount: Number(e.amount),
  description: e.description, expense_date: e.expense_date, litres: e.litres === '' ? null : e.litres, odometer_km: e.odometer_km === '' ? null : e.odometer_km, status: 'submitted' })).select().single())

/** Everything the accounting CSV needs, for issued-or-later invoices (drafts and pending approvals are not accounting records yet). */
export async function accountingExportData({ from: f, to } = {}) {
  let q = fromOrg('invoices').select('*, customer:customers!invoices_customer_id_fkey(name, customer_code), items:invoice_items!invoice_items_invoice_id_fkey(description, quantity, unit_price, line_total, tax_code, tax_rate, sort_order)').in('status', ['issued', 'partially_paid', 'paid', 'void']).order('issue_date')
  if (f) q = q.gte('issue_date', f)
  if (to) q = q.lte('issue_date', to)
  const invoices = (await unwrap(q.limit(5000))).map((i) => ({ ...i, items: [...(i.items || [])].sort((a, b) => a.sort_order - b.sort_order) }))
  let p = fromOrg('payments').select('*, invoice:invoices!payments_invoice_id_fkey(reference, customer:customers!invoices_customer_id_fkey(name))').order('paid_on')
  if (f) p = p.gte('paid_on', f)
  if (to) p = p.lte('paid_on', to)
  return { invoices, payments: await unwrap(p.limit(5000)) }
}
