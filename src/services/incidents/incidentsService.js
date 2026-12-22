import { from, rpc, unwrap, fromOrg } from '../supabase/helpers.js'
import { signedUrl } from '../supabase/storage.js'

export const listIncidents = ({ status, driverId } = {}) => {
  let q = fromOrg('incidents').select('*, drivers!incidents_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name)), vehicles!incidents_vehicle_id_fkey(registration_number), shipments!incidents_shipment_id_fkey(reference)').order('occurred_at', { ascending: false }).limit(300)
  if (status === 'open') q = q.neq('status', 'resolved')
  else if (status) q = q.eq('status', status)
  if (driverId) q = q.eq('driver_id', driverId)
  return unwrap(q)
}
export const updateIncident = (id, status, note) => rpc('update_incident', { p_id: id, p_status: status, p_note: note || null })
export const incidentPhotoUrl = (path) => signedUrl('incident-photos', path)
export const receiptUrl = (path) => signedUrl('receipts', path)
