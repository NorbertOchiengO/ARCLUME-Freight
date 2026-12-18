import { from, rpc, unwrap, unwrapWithCount, clean, range } from '../supabase/helpers.js'

export async function listInvoices({ status, search, customerId, overdue, page = 1, pageSize = 25 } = {}) {
  let q = from('invoices').select('*, customers(name, customer_code), shipments(reference)', { count: 'exact' }).order('created_at', { ascending: false })
  if (status) q = q.eq('status', status)
  if (customerId) q = q.eq('customer_id', customerId)
  if (search) q = q.ilike('reference', `%${search.trim()}%`)
  if (overdue) q = q.in('status', ['issued', 'partially_paid']).lt('due_date', new Date().toISOString().slice(0, 10))
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}
export const getInvoice = async (id) => {
  const inv = await unwrap(from('invoices').select('*, customers(*), shipments(reference, id, origin_name, destination_name)').eq('id', id).single())
  const [items, payments, doc] = await Promise.all([
    unwrap(from('invoice_items').select('*').eq('invoice_id', id).order('sort_order')),
    unwrap(from('payments').select('*, profiles!recorded_by(full_name)').eq('invoice_id', id).order('paid_on')),
    unwrap(from('documents').select('id').eq('invoice_id', id).neq('status', 'void').maybeSingle()),
  ])
  return { ...inv, items, payments, document_id: doc?.id || null }
}
export const listRules = () => unwrap(from('invoice_approval_rules').select('*').order('invoice_type'))
export const saveRule = (r) => unwrap(from('invoice_approval_rules').upsert(clean({
  invoice_type: r.invoice_type, label: r.label, description: r.description, auto_issue: !!r.auto_issue,
  auto_issue_max_amount: r.auto_issue_max_amount === '' || r.auto_issue_max_amount == null ? null : Number(r.auto_issue_max_amount),
  requires_delivery_confirmation: !!r.requires_delivery_confirmation, approver_roles: r.approver_roles, is_active: r.is_active ?? true,
}), { onConflict: 'invoice_type' }).select().single())

export const createInvoice = ({ customerId, shipmentId, invoiceType, items, vatRate, notes }) =>
  rpc('create_invoice', { p_customer: customerId, p_shipment: shipmentId || null, p_invoice_type: invoiceType || null, p_items: items, p_vat_rate: vatRate ?? null, p_notes: notes || null })
export const saveInvoiceItems = async (invoiceId, items) => {
  await unwrap(from('invoice_items').delete().eq('invoice_id', invoiceId))
  if (items.length) await unwrap(from('invoice_items').insert(items.map((i, n) => ({ invoice_id: invoiceId, kind: i.kind || 'transport', description: i.description, quantity: Number(i.quantity || 1),
    weight_kg: i.weight_kg === '' || i.weight_kg == null ? null : Number(i.weight_kg), unit_price: Number(i.unit_price || 0), sort_order: n }))))
}
export const updateInvoiceMeta = (id, v) => unwrap(from('invoices').update(clean({ vat_rate: v.vat_rate === '' ? undefined : Number(v.vat_rate), notes: v.notes, payment_instructions: v.payment_instructions })).eq('id', id).select().single())
export const submitInvoice = (id) => rpc('submit_invoice_for_approval', { p_id: id })
export const approveInvoice = (id, issue = true) => rpc('approve_invoice', { p_id: id, p_issue: issue })
export const issueInvoice = (id) => rpc('issue_invoice', { p_id: id })
export const voidInvoice = (id, reason) => rpc('void_invoice', { p_id: id, p_reason: reason })
export const recordPayment = (p) => rpc('record_payment', { p_invoice: p.invoiceId, p_amount: Number(p.amount), p_method: p.method, p_paid_on: p.paidOn || null, p_reference: p.reference || null, p_note: p.note || null })

// expenses
export const listExpenses = ({ status, vehicleId, driverId, from: f, to } = {}) => {
  let q = from('expenses').select('*, vehicles(registration_number), drivers(driver_code, profiles!drivers_profile_id_fkey(full_name)), shipments(reference)').order('expense_date', { ascending: false }).limit(500)
  if (status) q = q.eq('status', status)
  if (vehicleId) q = q.eq('vehicle_id', vehicleId)
  if (driverId) q = q.eq('driver_id', driverId)
  if (f) q = q.gte('expense_date', f)
  if (to) q = q.lte('expense_date', to)
  return unwrap(q)
}
export const reviewExpense = (id, status, note) => rpc('review_expense', { p_id: id, p_status: status, p_note: note || null })
export const createStaffExpense = (e) => unwrap(from('expenses').insert(clean({ vehicle_id: e.vehicle_id, driver_id: e.driver_id, shipment_id: e.shipment_id, category: e.category, amount: Number(e.amount),
  description: e.description, expense_date: e.expense_date, litres: e.litres === '' ? null : e.litres, odometer_km: e.odometer_km === '' ? null : e.odometer_km, status: 'submitted' })).select().single())
