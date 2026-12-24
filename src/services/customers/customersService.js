import { from, unwrap, unwrapWithCount, clean, orSearch, range, fromOrg } from '../supabase/helpers.js'

export async function listCustomers({ search, page = 1, pageSize = 25 } = {}) {
  let q = fromOrg('customers').select('*', { count: 'exact' }).is('deleted_at', null).order('name')
  const s = orSearch(['name', 'contact_name', 'email', 'customer_code'], search)
  if (s) q = q.or(s)
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}
export const allCustomers = () => unwrap(fromOrg('customers').select('id, name, customer_code, default_invoice_type').is('deleted_at', null).eq('is_active', true).order('name'))
export const getCustomer = (id) => unwrap(fromOrg('customers').select('*').eq('id', id).single())
export const saveCustomer = (v) => {
  const rec = clean(v)
  delete rec.id; delete rec.customer_code; delete rec.created_at; delete rec.updated_at
  return v.id ? unwrap(fromOrg('customers').update(rec).eq('id', v.id).select().single()) : unwrap(fromOrg('customers').insert(rec).select().single())
}
export const customerShipments = (id) => unwrap(fromOrg('shipment_directory').select('*').eq('customer_id', id).order('created_at', { ascending: false }).limit(100))
export const customerInvoices = (id) => unwrap(fromOrg('invoices').select('*').eq('customer_id', id).order('created_at', { ascending: false }).limit(100))

// Operating-authority verification (US organisations). The lookup runs server-side (fmcsa-lookup): the FMCSA key never reaches the browser.
import { rpc } from '../supabase/helpers.js'
import { requireSupabase } from '../supabase/client.js'
import { requireActiveOrg } from '../supabase/activeOrg.js'
export const authorityStatus = (customerId) => rpc('authority_status', { p_customer: customerId })
export const listAuthoritySnapshots = (customerId, limit = 10) => rpc('list_authority_snapshots', { p_customer: customerId, p_limit: limit })
export async function runFmcsaLookup({ customerId, kind, value }) {
  const { data, error } = await requireSupabase().functions.invoke('fmcsa-lookup', { body: { org_id: requireActiveOrg(), customer_id: customerId, kind, value } })
  if (error) {
    // supabase-js hides the JSON body of a non-2xx answer in error.context; read our own message from it.
    let msg = 'FMCSA lookup failed'
    try { msg = (await error.context.json()).error || msg } catch { /* keep generic */ }
    throw new Error(msg)
  }
  return data
}
