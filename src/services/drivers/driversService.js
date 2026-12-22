import { requireActiveOrg } from '../supabase/activeOrg.js'
import { from, rpc, unwrap, unwrapWithCount, clean, orSearch, range, fromOrg } from '../supabase/helpers.js'
import { inviteUser } from '../auth/authService.js'

export async function listDrivers({ search, filter, page = 1, pageSize = 25 } = {}) {
  let q = fromOrg('driver_directory').select('*', { count: 'exact' }).order('full_name', { ascending: true })
  const s = orSearch(['full_name', 'driver_code', 'licence_number', 'email'], search)
  if (s) q = q.or(s)
  const today = new Date().toISOString().slice(0, 10)
  switch (filter) {
    case 'active': q = q.eq('employment_status', 'active'); break
    case 'on_duty': q = q.eq('on_duty', true); break
    case 'off_duty': q = q.eq('employment_status', 'active').or('on_duty.is.null,on_duty.eq.false'); break
    case 'assigned': q = q.eq('has_active_assignment', true); break
    case 'available': q = q.eq('employment_status', 'active').eq('has_active_assignment', false).gte('licence_expiry', today); break
    case 'licence_expired': q = q.lt('licence_expiry', today); break
    case 'licence_expiring': q = q.eq('licence_expiring', true); break
    case 'inactive': q = q.neq('employment_status', 'active'); break
    default: break
  }
  const [a, b] = range(page, pageSize)
  return unwrapWithCount(q.range(a, b))
}

export const getDriver = (id) => unwrap(fromOrg('driver_directory').select('*').eq('id', id).single())
/** Licence classes of the ACTIVE organisation's region (empty when the region has none defined). */
export const listLicenceCategories = (regionCode) => (regionCode ? unwrap(from('licence_classes').select('*').eq('region_code', regionCode).order('rank')) : Promise.resolve([]))

const toList = (v) => (Array.isArray(v) ? v : String(v || '').split(',').map((x) => x.trim()).filter(Boolean))

/** Create the driver record, then send the account invitation (Edge Function). */
export async function createAndInviteDriver(values) {
  const res = await inviteUser({
    email: values.email, full_name: values.full_name, role: 'driver',
    driver: clean({
      address: values.address, emergency_contact_name: values.emergency_contact_name, emergency_contact_phone: values.emergency_contact_phone,
      years_experience: values.years_experience === '' ? null : Number(values.years_experience), licence_number: values.licence_number,
      licence_category: values.licence_category, licence_expiry: values.licence_expiry, qualifications: values.qualifications || [],
      date_joined: values.date_joined, phone: values.phone,
      licence_endorsements: toList(values.licence_endorsements), licence_restrictions: toList(values.licence_restrictions),
      medical_certificate_expiry: values.medical_certificate_expiry || undefined,
    }),
  })
  return res
}

export async function updateDriver(id, values) {
  const patch = clean({
    address: values.address, emergency_contact_name: values.emergency_contact_name, emergency_contact_phone: values.emergency_contact_phone,
    years_experience: values.years_experience === '' || values.years_experience == null ? null : Number(values.years_experience),
    licence_number: values.licence_number, licence_category: values.licence_category, licence_expiry: values.licence_expiry,
    licence_endorsements: toList(values.licence_endorsements), licence_restrictions: toList(values.licence_restrictions),
    medical_certificate_expiry: values.medical_certificate_expiry || null,
    qualifications: values.qualifications, employment_status: values.employment_status, date_joined: values.date_joined, notes: values.notes,
  })
  return unwrap(fromOrg('drivers').update(patch).eq('id', id).select().single())
}

export async function updateDriverProfile(profileId, { full_name, phone }) {
  return rpc('update_member_profile', { p_org: requireActiveOrg(), p_profile: profileId, p_full_name: full_name, p_phone: phone ?? null })
}
// Per-organisation access (organization_members.status), NOT the global account flag.
export const setAccountActive = (profileId, is_active) => rpc('set_member_status', { p_org: requireActiveOrg(), p_profile: profileId, p_status: is_active ? 'active' : 'revoked' })

/** Assign (or clear) the driver's default vehicle: vehicles.default_driver_id is the single source of truth. */
export async function assignDefaultVehicle(driverId, vehicleId) {
  await unwrap(fromOrg('vehicles').update({ default_driver_id: null }).eq('default_driver_id', driverId))
  if (vehicleId) await unwrap(fromOrg('vehicles').update({ default_driver_id: driverId }).eq('id', vehicleId))
}

export const driverAssignments = (driverId) =>
  unwrap(fromOrg('assignments').select('*, vehicles!assignments_vehicle_id_fkey(registration_number), routes!assignments_route_id_fkey(name), shipments!shipments_assignment_id_fkey(id, reference, status, destination_name)').eq('driver_id', driverId).order('scheduled_start', { ascending: false }).limit(50))
export const driverAttendance = (driverId, limit = 60) => unwrap(fromOrg('attendance').select('*').eq('driver_id', driverId).order('work_date', { ascending: false }).limit(limit))
export const driverIncidents = (driverId) => unwrap(fromOrg('incidents').select('*').eq('driver_id', driverId).order('occurred_at', { ascending: false }).limit(50))
export const driverPerformance = (from_, to, ) => rpc('driver_performance', { p_org_id: requireActiveOrg(), p_from: from_, p_to: to })
