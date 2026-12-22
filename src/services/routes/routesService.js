import { from, unwrap, clean, fromOrg } from '../supabase/helpers.js'

export const listRoutes = (status) => {
  let q = fromOrg('routes').select('*, route_stops(count)').is('deleted_at', null).order('created_at', { ascending: false }).limit(200)
  if (status) q = q.eq('status', status)
  return unwrap(q)
}
export const getRoute = async (id) => {
  const route = await unwrap(fromOrg('routes').select('*').eq('id', id).single())
  const stops = await unwrap(fromOrg('route_stops').select('*').eq('route_id', id).order('sequence'))
  return { ...route, stops }
}
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v))
export async function saveRoute(values, stops) {
  const rec = clean({
    name: values.name, origin_name: values.origin_name, origin_lat: num(values.origin_lat), origin_lng: num(values.origin_lng), destination_name: values.destination_name,
    dest_lat: num(values.dest_lat), dest_lng: num(values.dest_lng), distance_km: num(values.distance_km), est_duration_min: num(values.est_duration_min),
    geometry: values.geometry || null, routing_provider: values.routing_provider, delivery_instructions: values.delivery_instructions, status: values.status,
  })
  const saved = values.id ? await unwrap(fromOrg('routes').update(rec).eq('id', values.id).select().single()) : await unwrap(fromOrg('routes').insert(rec).select().single())
  await unwrap(fromOrg('route_stops').delete().eq('route_id', saved.id))
  if (stops?.length) {
    await unwrap(fromOrg('route_stops').insert(stops.map((s, i) => clean({
      route_id: saved.id, sequence: i, stop_type: s.stop_type || 'waypoint', name: s.name, address: s.address, lat: num(s.lat), lng: num(s.lng),
      shipment_id: s.shipment_id || null, planned_arrival: s.planned_arrival || null, instructions: s.instructions,
    }))))
  }
  return saved
}
export const cancelRoute = (id) => unwrap(fromOrg('routes').update({ status: 'cancelled' }).eq('id', id))
