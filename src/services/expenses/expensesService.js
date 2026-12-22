import { from, unwrap, fromOrg, ownPath } from '../supabase/helpers.js'
import { perform, newId } from '../offline/driverActions.js'
import { uploadOwn } from '../supabase/storage.js'

export const myExpenses = () => unwrap(fromOrg('expenses').select('*').order('created_at', { ascending: false }).limit(60))

/** Receipt (optional) is uploaded first; when offline both the upload and the RPC are queued together and replayed in order. */
export async function submitExpense(userId, e, receipt) {
  const clientId = newId()
  const uploads = []
  let receiptPath = null
  if (receipt) { receiptPath = ownPath(userId, `receipt-${clientId}.jpg`); uploads.push({ bucket: 'receipts', path: receiptPath, blob: receipt }) }
  return perform('submit_expense', {
    p_category: e.category, p_amount: Number(e.amount), p_description: e.description || null, p_expense_date: e.expense_date || null, p_trip: e.trip || null, p_shipment: e.shipment || null,
    p_receipt_path: receiptPath, p_litres: e.litres === '' || e.litres == null ? null : Number(e.litres), p_odometer: e.odometer === '' || e.odometer == null ? null : Number(e.odometer), p_client_id: clientId,
  }, { label: `Expense ${e.category} ${e.amount}`, uploads })
}
