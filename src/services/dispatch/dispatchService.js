import { from, rpc, unwrap, fromOrg } from '../supabase/helpers.js'

export const checkAssignment = ({ driverId, vehicleId, start, end, shipmentIds, excludeId }) =>
  rpc('check_assignment', { p_driver: driverId, p_vehicle: vehicleId, p_start: start, p_end: end, p_shipments: shipmentIds || [], p_exclude: excludeId || null })

export const createAssignment = (a) =>
  rpc('create_assignment', { p_driver: a.driverId, p_vehicle: a.vehicleId, p_start: a.start, p_end: a.end, p_shipments: a.shipmentIds, p_route: a.routeId || null, p_instructions: a.instructions || null, p_acknowledge_warnings: !!a.acknowledge })
export const updateAssignment = (id, a) =>
  rpc('update_assignment', { p_id: id, p_driver: a.driverId, p_vehicle: a.vehicleId, p_start: a.start, p_end: a.end, p_shipments: a.shipmentIds, p_route: a.routeId || null, p_instructions: a.instructions || null, p_acknowledge_warnings: !!a.acknowledge })
export const cancelAssignment = (id, reason) => rpc('cancel_assignment', { p_id: id, p_reason: reason })

export const listAssignments = ({ status, driverId, vehicleId, from: f, to } = {}) => {
  let q = fromOrg('assignments').select('*, drivers!assignments_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name)), vehicles!assignments_vehicle_id_fkey(registration_number, fleet_id, max_payload_kg, ownership_type), routes!assignments_route_id_fkey(name, reference), trips!trips_assignment_id_fkey(id, status, reference), shipments!shipments_assignment_id_fkey(id, reference, status, destination_name, total_weight_kg)')
    .order('scheduled_start', { ascending: false }).limit(300)
  if (status) q = Array.isArray(status) ? q.in('status', status) : q.eq('status', status)
  if (driverId) q = q.eq('driver_id', driverId)
  if (vehicleId) q = q.eq('vehicle_id', vehicleId)
  if (f) q = q.gte('scheduled_end', f)
  if (to) q = q.lte('scheduled_start', to)
  return unwrap(q)
}
export const getAssignment = (id) => unwrap(fromOrg('assignments').select('*, drivers!assignments_driver_id_fkey(id, driver_code, profile_id, profiles!drivers_profile_id_fkey(full_name, phone)), vehicles!assignments_vehicle_id_fkey(*), routes!assignments_route_id_fkey(*), trips!trips_assignment_id_fkey(*), shipments!shipments_assignment_id_fkey(*)').eq('id', id).single())
export const dispatchNoteFor = (assignmentId) => unwrap(fromOrg('dispatch_notes').select('*, documents(*)').eq('assignment_id', assignmentId).maybeSingle())
export const dispatchChecks = (assignmentId) => rpc('get_dispatch_checks', { p_assignment: assignmentId })
export const createDispatchNote = (assignmentId) => rpc('create_dispatch_note', { p_assignment: assignmentId })
export const updateDispatchChecklist = (documentId, checklist) => rpc('update_dispatch_checklist', { p_document: documentId, p_checklist: checklist })
export const cargoAcknowledgements = (assignmentId) => unwrap(fromOrg('cargo_acknowledgements').select('*').eq('assignment_id', assignmentId).order('acknowledged_at', { ascending: false }))
