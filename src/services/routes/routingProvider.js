// Modular routing: swap providers by changing ROUTING_PROVIDER in the `route-plan` Edge Function (OSRM / Valhalla / GraphHopper)
// or by registering another provider here. The browser never calls a public routing server directly, so the provider's
// usage policy and any API key stay on the server side. With no provider configured we return a clearly-labelled straight-line ESTIMATE.
import { supabase } from '../supabase/client.js'
import { haversine } from '../../lib/geo.js'

/** points: [{lat,lng}, ...] in driving order (origin, stops…, destination). */
export async function planRoute(points) {
  if (points.length < 2) throw Object.assign(new Error('Add an origin and a destination first.'), { friendly: true })
  if (supabase) {
    try {
      const { data, error } = await supabase.functions.invoke('route-plan', { body: { points } })
      if (!error && data?.geometry) return data
    } catch { /* fall through to estimate */ }
  }
  return estimateRoute(points)
}

/** Straight-line fallback: distance x 1.3 road factor, 60 km/h. Marked provider:'estimate' so the UI can say so. */
export function estimateRoute(points) {
  let m = 0
  for (let i = 0; i < points.length - 1; i++) m += haversine(points[i], points[i + 1])
  const km = (m / 1000) * 1.3
  return {
    provider: 'estimate',
    distance_km: Math.round(km * 10) / 10,
    duration_min: Math.round((km / 60) * 60),
    geometry: points.map((p) => [p.lat, p.lng]),
    note: 'Straight-line estimate. Configure a routing provider (see README) for road-accurate distance and time.',
  }
}
