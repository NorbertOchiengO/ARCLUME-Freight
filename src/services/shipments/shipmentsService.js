import { from, rpc, unwrap, unwrapWithCount, clean, orSearch, range, fromOrg } from '../supabase/helpers.js'
import { ACTIVE_SHIPMENT_STATUSES } from '../../lib/status.js'

export async function listShipments({ search, status, statusGroup, customerId, driverId, overdue, page = 1, pageSize = 25 } = {}) {
  let q = fromOrg('shipment_directory').select('*', { count: 'exact' }).order('created_at', { ascending: false })
  const s = orSearch(['reference', 'customer_name', 'origin_name', 'destination_name', 'driver_name'], search)
  if (s) q = q.or(s)
  if (status) q = q.eq('status', status)
  if (statusGroup === 'active') q = q.in('status', ACTIVE_SHIPMENT_STATUSES)
  if (statusGroup === 'completed') q = q.in('status', ['delivered', 'completed', 'partially_delivered'])
  if (statusGroup === 'pending_dispatch') q = q.in('status', ['pending', 'assigned', 'ready_for_dispatch'])
  if (statusGroup === 'delayed') q = q.or('status.eq.delayed,overdue.eq.true')
  if (customerId) q = q.eq('customer_id', customerId)
  if (driverId) q = q.eq('driver_id', driverId)
  if (overdue) q = q.eq('overdue', true)
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}
export const unassignedShipments = () =>
  unwrap(fromOrg('shipment_directory').select('*').in('status', ['pending']).is('assignment_id', null).order('est_departure', { nullsFirst: false }))
export const getShipment = (id) => unwrap(fromOrg('shipment_directory').select('*').eq('id', id).single())
export const getShipmentSecrets = (id) => unwrap(fromOrg('shipment_secrets').select('*').eq('shipment_id', id).maybeSingle())
export const shipmentHistory = (id) => unwrap(fromOrg('shipment_status_history').select('*, profiles!changed_by(full_name)').eq('shipment_id', id).order('created_at'))
export const shipmentCargo = (id) => unwrap(fromOrg('cargo_items').select('*').eq('shipment_id', id).order('created_at'))
export const shipmentContainers = (id) => unwrap(fromOrg('containers').select('*').eq('shipment_id', id).order('container_no'))
export const shipmentStops = (id) => unwrap(fromOrg('shipment_stops').select('*').eq('shipment_id', id).order('sequence'))
export const shipmentEvents = async (id) => unwrap(fromOrg('trip_events').select('*').eq('shipment_id', id).order('occurred_at'))
export const shipmentDocuments = (id) => unwrap(fromOrg('documents').select('*').eq('shipment_id', id).order('created_at', { ascending: false }))

const SHIP_FIELDS = ['customer_id', 'service_type', 'priority', 'origin_name', 'origin_address', 'origin_lat', 'origin_lng', 'destination_name', 'destination_address', 'dest_lat', 'dest_lng',
  'consignee_name', 'consignee_phone', 'special_handling', 'internal_notes', 'public_note', 'est_departure', 'est_arrival', 'quoted_amount', 'invoice_type']
const NUM = ['origin_lat', 'origin_lng', 'dest_lat', 'dest_lng', 'quoted_amount']
function payload(v) {
  const o = {}
  for (const k of SHIP_FIELDS) if (v[k] !== undefined) o[k] = NUM.includes(k) && v[k] !== '' && v[k] !== null ? Number(v[k]) : v[k]
  return clean(o)
}
export const createShipment = (v) => unwrap(fromOrg('shipments').insert(payload(v)).select().single())
export const updateShipment = (id, v) => unwrap(fromOrg('shipments').update(payload(v)).eq('id', id).select().single())

// cargo / containers / intermediate stops
const cargoRec = (v) => clean({
  shipment_id: v.shipment_id, container_id: v.container_id || null, description: v.description, category: v.category || 'general', quantity: Number(v.quantity || 1), package_type: v.package_type,
  weight_kg: Number(v.weight_kg || 0), length_cm: v.length_cm === '' ? null : v.length_cm, width_cm: v.width_cm === '' ? null : v.width_cm, height_cm: v.height_cm === '' ? null : v.height_cm,
  hazardous: !!v.hazardous, handling_instructions: v.handling_instructions,
})
export const saveCargo = (v) => v.id ? unwrap(fromOrg('cargo_items').update(cargoRec(v)).eq('id', v.id).select().single()) : unwrap(fromOrg('cargo_items').insert(cargoRec(v)).select().single())
export const deleteCargo = (id) => unwrap(fromOrg('cargo_items').delete().eq('id', id))
const containerRec = (v) => clean({ shipment_id: v.shipment_id, container_no: String(v.container_no || '').toUpperCase().replace(/\s+/g, ''), container_type: v.container_type, seal_no: v.seal_no,
  tare_kg: v.tare_kg === '' ? null : v.tare_kg, gross_kg: v.gross_kg === '' ? null : v.gross_kg, notes: v.notes })
export const saveContainer = (v) => v.id ? unwrap(fromOrg('containers').update(containerRec(v)).eq('id', v.id).select().single()) : unwrap(fromOrg('containers').insert(containerRec(v)).select().single())
export const deleteContainer = (id) => unwrap(fromOrg('containers').delete().eq('id', id))
export async function saveShipmentStops(shipmentId, stops) {
  await unwrap(fromOrg('shipment_stops').delete().eq('shipment_id', shipmentId))
  if (!stops.length) return []
  return unwrap(fromOrg('shipment_stops').insert(stops.map((s, i) => clean({ shipment_id: shipmentId, sequence: i, name: s.name, address: s.address, lat: s.lat === '' ? null : s.lat, lng: s.lng === '' ? null : s.lng, instructions: s.instructions }))).select())
}

// status workflow (server enforces transitions, reasons and the delivery-confirmation rule)
export const setShipmentStatus = (id, to, note) => rpc('set_shipment_status', { p_shipment: id, p_to: to, p_note: note || null })
export const correctShipmentStatus = (id, to, reason) => rpc('correct_shipment_status', { p_shipment: id, p_to: to, p_reason: reason })
export const softDeleteShipment = (id) => unwrap(fromOrg('shipments').update({ deleted_at: new Date().toISOString() }).eq('id', id).eq('status', 'pending'))

// quote requests (public website enquiries)
export const listQuoteRequests = (status) => {
  let q = fromOrg('quote_requests').select('*').order('created_at', { ascending: false }).limit(200)
  if (status) q = q.eq('status', status)
  return unwrap(q)
}
export const updateQuoteRequest = (id, patch) => unwrap(fromOrg('quote_requests').update(clean(patch)).eq('id', id).select().single())
export const convertQuote = (id, customerId) => rpc('convert_quote_to_shipment', { p_quote: id, p_customer: customerId || null })
