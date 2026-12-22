import { from, rpc, unwrap, fromOrg } from '../supabase/helpers.js'
import { requireSupabase } from '../supabase/client.js'
import { getActiveOrgId } from '../supabase/activeOrg.js'

export const liveFleet = () => unwrap(fromOrg('live_fleet').select('*'))
export const tripTrack = (tripId, limit = 2000) => unwrap(fromOrg('gps_locations').select('lat, lng, recorded_at, accuracy_m, speed_mps').eq('trip_id', tripId).order('recorded_at').limit(limit))
export const tripEvents = (tripId) => unwrap(fromOrg('trip_events').select('*').eq('trip_id', tripId).order('occurred_at'))
export const getTrip = (id) => unwrap(fromOrg('trips').select('*, assignments!trips_assignment_id_fkey(reference, scheduled_start, scheduled_end, route_id), vehicles!trips_vehicle_id_fkey(registration_number), drivers!trips_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name))').eq('id', id).single())
export const recentTrips = (limit = 30) => unwrap(fromOrg('trips').select('*, assignments!trips_assignment_id_fkey(reference), vehicles!trips_vehicle_id_fkey(registration_number), drivers!trips_driver_id_fkey(driver_code, profiles!drivers_profile_id_fkey(full_name))').order('created_at', { ascending: false }).limit(limit))
export const correctTripEvent = (eventId, note, reason, changes) => rpc('correct_trip_event', { p_event: eventId, p_note: note, p_reason: reason, p_changes: changes || {} })

/** Realtime: new GPS points + trip status changes. Returns an unsubscribe function. RLS applies to Realtime, so only staff receive rows. */
export function subscribeFleet({ onPoint, onTripChange, onEvent }) {
  const sb = requireSupabase()
  const org = getActiveOrgId()
  const f = org ? { filter: `org_id=eq.${org}` } : {}
  const ch = sb.channel(`fleet-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'gps_locations', ...f }, (p) => onPoint?.(p.new))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', ...f }, (p) => onTripChange?.(p.new, p.eventType))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trip_events', ...f }, (p) => onEvent?.(p.new))
    .subscribe()
  return () => sb.removeChannel(ch)
}

// ---- public website lookup (anon-safe RPC) --------------------------------------------------------------------------------
export async function publicTrack(reference, code) {
  const { data, error } = await requireSupabase().rpc('public_track_shipment', { p_reference: reference, p_code: code || null })
  if (error) {
    const msg = /Too many/i.test(error.message) ? error.message : 'We could not check that reference right now. Please try again shortly.'
    throw Object.assign(new Error(msg), { friendly: true })
  }
  return data
}
export async function publicQuote(values, honeypot) {
  const { data, error } = await requireSupabase().rpc('submit_quote_request', {
    p_name: values.name, p_business: values.business || null, p_email: values.email, p_phone: values.phone, p_origin: values.origin, p_destination: values.destination,
    p_service: values.service, p_date: values.date || null, p_cargo: values.cargo, p_requirements: values.requirements || null, p_website: honeypot || null, p_carrier: new URLSearchParams(globalThis.location?.search || '').get('carrier') || null,
  })
  if (error) {
    const msg = /Too many/i.test(error.message) ? error.message : /invalid/i.test(error.message) ? error.message : 'We could not send your request. Please try again or call us.'
    throw Object.assign(new Error(msg), { friendly: true })
  }
  return data
}
