// Modular routing: swap providers by changing ROUTING_PROVIDER in the `route-plan` Edge Function (OSRM / Valhalla / GraphHopper)
// or by registering another provider here. The browser never calls a public routing server directly, so the provider's
// usage policy and any API key stay on the server side. With no provider configured we return a clearly-labelled straight-line ESTIMATE.
import { supabase } from '../supabase/client.js'
import { haversine } from '../../lib/geo.js'
import { requireActiveOrg } from '../supabase/activeOrg.js'

/**
 * points: [{lat,lng}, ...] in driving order (origin, stops…, destination).
 * opts.vehicleId: sends that vehicle's recorded weight / height / axles to truck-aware providers. opts.fromVehiclePosition: adds the empty leg
 * from the vehicle's last recorded GPS position. If the server cannot route, the answer is a labelled straight-line estimate and says WHY.
 */
export async function planRoute(points, opts = {}) {
  if (points.length < 2) throw Object.assign(new Error('Add an origin and a destination first.'), { friendly: true })
  let reason = 'No routing provider answered.'
  if (supabase) {
    try {
      const { data, error } = await supabase.functions.invoke('route-plan', { body: { org_id: requireActiveOrg(), points, vehicle_id: opts.vehicleId || undefined, from_vehicle_position: !!opts.fromVehiclePosition } })
      if (!error && data?.geometry) return data
      if (error) { try { reason = (await error.context.json()).error || reason } catch { /* generic */ } }
    } catch { /* fall through to estimate */ }
  }
  return { ...estimateRoute(points), note: `Straight-line estimate. ${reason}` }
}

/** Straight-line fallback: distance x 1.3 road factor, 60 km/h. Marked provider:'estimate' so the UI can say so. */
export function estimateRoute(points) {
  let m = 0
  for (let i = 0; i < points.length - 1; i++) m += haversine(points[i], points[i + 1])
  const km = (m / 1000) * 1.3
  return {
    provider: 'estimate', truck_aware: false, vehicle_params_used: [], vehicle_params_missing: [],
    distance_km: Math.round(km * 10) / 10,
    duration_min: Math.round((km / 60) * 60),
    geometry: points.map((p) => [p.lat, p.lng]),
    note: 'Straight-line estimate. Configure a routing provider (see README) for road-accurate distance and time.',
  }
}
