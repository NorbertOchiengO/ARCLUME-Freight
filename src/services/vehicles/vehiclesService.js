import { from, rpc, unwrap, unwrapWithCount, clean, orSearch, range, fromOrg } from '../supabase/helpers.js'
import { uploadTo, signedUrl } from '../supabase/storage.js'
import { requireActiveOrg } from '../supabase/activeOrg.js'

export async function listVehicles({ search, filter, page = 1, pageSize = 25 } = {}) {
  let q = fromOrg('vehicle_directory').select('*', { count: 'exact' }).order('registration_number')
  const s = orSearch(['registration_number', 'make', 'model', 'fleet_id', 'asset_serial_no', 'supplier_name'], search)
  if (s) q = q.or(s)
  switch (filter) {
    case 'owned': q = q.eq('ownership_type', 'owned'); break
    case 'hired': q = q.eq('ownership_type', 'hired'); break
    case 'available': q = q.eq('availability_status', 'available'); break
    case 'in_use': q = q.eq('availability_status', 'in_use'); break
    case 'maintenance': q = q.in('availability_status', ['maintenance', 'unavailable']); break
    case 'compliance': q = q.or('insurance_expired.eq.true,inspection_expired.eq.true'); break
    default: break
  }
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}
export const listAvailableVehicles = () => unwrap(fromOrg('vehicle_directory').select('*').order('registration_number'))
export const getVehicle = (id) => unwrap(fromOrg('vehicle_directory').select('*').eq('id', id).single())

const VEHICLE_FIELDS = ['registration_number', 'make', 'model', 'vehicle_type', 'ownership_type', 'required_licence_category', 'capacity_cbm', 'max_payload_kg', 'fuel_type',
  'current_mileage_km', 'default_driver_id', 'availability_status', 'unavailable_reason', 'insurance_provider', 'insurance_policy_no', 'insurance_expiry', 'inspection_expiry',
  'last_inspection_date', 'acquisition_date', 'acquisition_cost', 'ownership_doc_ref', 'notes',
  'vin', 'plate_country', 'gvwr_kg', 'axle_count', 'height_m', 'hazmat', 'equipment_type']
const numeric = ['capacity_cbm', 'max_payload_kg', 'current_mileage_km', 'acquisition_cost', 'gvwr_kg', 'axle_count', 'height_m']
function vehiclePayload(values) {
  const out = {}
  for (const k of VEHICLE_FIELDS) if (values[k] !== undefined) out[k] = numeric.includes(k) && values[k] !== '' && values[k] !== null ? Number(values[k]) : values[k]
  return clean(out)
}

/** Owned vehicles get a system asset serial; hired vehicles must come with supplier + hire details (atomic in the RPC). */
export const registerVehicle = (values, hire) => rpc('register_vehicle', { p_vehicle: { ...vehiclePayload(values), org_id: requireActiveOrg() }, p_hire: hire ? clean({ ...hire, hire_charge: hire.hire_charge === '' ? 0 : Number(hire.hire_charge) }) : null })
export async function updateVehicle(id, values) {
  const payload = vehiclePayload(values)
  delete payload.ownership_type
  return unwrap(fromOrg('vehicles').update(payload).eq('id', id).select().single())
}
export const setVehicleAvailability = (id, availability_status, unavailable_reason = null) =>
  unwrap(fromOrg('vehicles').update({ availability_status, unavailable_reason }).eq('id', id).select().single())

export const getHireAgreement = (vehicleId) => unwrap(fromOrg('vehicle_hire_agreements').select('*').eq('vehicle_id', vehicleId).order('hire_start', { ascending: false }))
export const updateHireAgreement = (id, v) => unwrap(fromOrg('vehicle_hire_agreements').update(clean({ ...v, hire_charge: v.hire_charge === '' ? 0 : Number(v.hire_charge) })).eq('id', id).select().single())

// ---- documents ----
export const listVehicleDocuments = (vehicleId) => unwrap(fromOrg('vehicle_documents').select('*').eq('vehicle_id', vehicleId).order('created_at', { ascending: false }))
export async function addVehicleDocument(vehicleId, { doc_type, title, issued_on, expires_on, notes }, file) {
  let storage_path = null
  if (file) storage_path = await uploadTo('vehicle-documents', `${requireActiveOrg()}/${vehicleId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, '_')}`, file)
  return unwrap(fromOrg('vehicle_documents').insert(clean({ vehicle_id: vehicleId, doc_type, title, issued_on, expires_on, notes, storage_path })).select().single())
}
export const vehicleDocumentUrl = (path) => signedUrl('vehicle-documents', path)

// ---- maintenance ----
export const listMaintenance = ({ vehicleId, status } = {}) => {
  let q = fromOrg('vehicle_maintenance').select('*, vehicles(registration_number, fleet_id)').order('scheduled_for', { ascending: false, nullsFirst: false }).limit(200)
  if (vehicleId) q = q.eq('vehicle_id', vehicleId)
  if (status) q = q.eq('status', status)
  return unwrap(q)
}
export const saveMaintenance = (values) => {
  const rec = clean({ ...values, cost: values.cost === '' ? null : values.cost, mileage_km: values.mileage_km === '' ? null : values.mileage_km, next_due_km: values.next_due_km === '' ? null : values.next_due_km })
  delete rec.vehicles
  return values.id ? unwrap(fromOrg('vehicle_maintenance').update(rec).eq('id', values.id).select().single()) : unwrap(fromOrg('vehicle_maintenance').insert(rec).select().single())
}
export const vehicleExpenses = (vehicleId) => unwrap(fromOrg('expenses').select('*').eq('vehicle_id', vehicleId).order('expense_date', { ascending: false }).limit(100))
export const vehicleTrips = (vehicleId) => unwrap(fromOrg('trips').select('*, drivers!trips_driver_id_fkey(driver_code)').eq('vehicle_id', vehicleId).order('created_at', { ascending: false }).limit(30))
