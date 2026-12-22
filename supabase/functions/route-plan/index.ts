// Routing provider adapter. The browser never calls a routing server directly, so the provider's usage policy and API key stay here.
// Configure with secrets:  ROUTING_PROVIDER = osrm | valhalla | graphhopper    ROUTING_BASE_URL = https://your-router.example.com    ROUTING_API_KEY (graphhopper)
// There is deliberately NO default endpoint: the public demo servers (e.g. router.project-osrm.org) are not licensed for production traffic.
import { adminClient, HttpError, requireCaller } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'

type Pt = { lat: number; lng: number }
type Plan = { provider: string; distance_km: number; duration_min: number; geometry: [number, number][] }

// Google-style encoded polyline (precision 5 or 6).
function decode(str: string, precision: number): [number, number][] {
  let i = 0, lat = 0, lng = 0
  const out: [number, number][] = []; const f = 10 ** precision
  while (i < str.length) {
    for (const axis of [0, 1]) {
      let shift = 0, result = 0, b: number
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5 } while (b >= 0x20)
      const d = result & 1 ? ~(result >> 1) : result >> 1
      if (axis === 0) lat += d; else lng += d
    }
    out.push([lat / f, lng / f])
  }
  return out
}

async function osrm(base: string, pts: Pt[]): Promise<Plan> {
  const coords = pts.map((p) => `${p.lng},${p.lat}`).join(';')
  const r = await fetch(`${base}/route/v1/driving/${coords}?overview=full&geometries=geojson`)
  const j = await r.json()
  if (!r.ok || j.code !== 'Ok') throw new Error(j.message || 'OSRM could not route those points')
  const rt = j.routes[0]
  return { provider: 'osrm', distance_km: Math.round(rt.distance / 100) / 10, duration_min: Math.round(rt.duration / 60), geometry: rt.geometry.coordinates.map(([lng, lat]: number[]) => [lat, lng]) }
}
async function valhalla(base: string, pts: Pt[]): Promise<Plan> {
  const r = await fetch(`${base}/route`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locations: pts.map((p) => ({ lat: p.lat, lon: p.lng })), costing: 'truck', directions_options: { units: 'kilometers' } }) })
  const j = await r.json()
  if (!r.ok || !j.trip) throw new Error(j.error || 'Valhalla could not route those points')
  const legs = j.trip.legs as { shape: string }[]
  return { provider: 'valhalla', distance_km: Math.round(j.trip.summary.length * 10) / 10, duration_min: Math.round(j.trip.summary.time / 60), geometry: legs.flatMap((l) => decode(l.shape, 6)) }
}
async function graphhopper(base: string, key: string, pts: Pt[]): Promise<Plan> {
  const q = pts.map((p) => `point=${p.lat},${p.lng}`).join('&')
  const r = await fetch(`${base}/route?${q}&profile=truck&points_encoded=false&key=${encodeURIComponent(key)}`)
  const j = await r.json()
  if (!r.ok || !j.paths?.length) throw new Error(j.message || 'GraphHopper could not route those points')
  const p = j.paths[0]
  return { provider: 'graphhopper', distance_km: Math.round(p.distance / 100) / 10, duration_min: Math.round(p.time / 60000), geometry: p.points.coordinates.map(([lng, lat]: number[]) => [lat, lng]) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    const caller = await requireCaller(req)
    // Authority comes from organization_members (profiles.role is only a hint). Routing is org-independent, so any active dispatch role in any org suffices.
    if (caller.role !== 'super_admin') {
      const { data: m } = await adminClient().from('organization_members').select('org_id').eq('profile_id', caller.id).eq('status', 'active').in('org_role', ['operations_manager', 'dispatcher']).limit(1)
      if (!m?.length) throw new HttpError(403, 'Not allowed')
    }
    const { points } = await req.json()
    if (!Array.isArray(points) || points.length < 2 || points.length > 25) throw new HttpError(400, 'Provide between 2 and 25 points')
    const pts: Pt[] = points.map((p: Pt) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
    if (pts.some((p) => !Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180)) throw new HttpError(400, 'Invalid coordinates')

    const provider = Deno.env.get('ROUTING_PROVIDER'); const base = (Deno.env.get('ROUTING_BASE_URL') ?? '').replace(/\/$/, '')
    if (!provider || !base) return json(req, { error: 'No routing provider is configured on the server' }, 501) // client falls back to a labelled estimate
    const plan = provider === 'osrm' ? await osrm(base, pts) : provider === 'valhalla' ? await valhalla(base, pts) : provider === 'graphhopper' ? await graphhopper(base, Deno.env.get('ROUTING_API_KEY') ?? '', pts) : null
    if (!plan) throw new HttpError(500, `Unknown ROUTING_PROVIDER "${provider}"`)
    return json(req, plan)
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    return json(req, { error: (e as Error).message || 'Routing failed' }, 502)
  }
})
