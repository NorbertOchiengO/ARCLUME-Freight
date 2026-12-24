// Routing adapters. HERE parameters follow the Routing API v8 docs read in Phase 3 (https://docs.here.com/routing/docs/routing-v8-truck-routing):
//   GET https://router.hereapi.com/v8/routes?transportMode=truck&origin=lat,lng&destination=lat,lng&via=lat,lng...&return=summary,polyline
//       &vehicle[grossWeight]=<kg>&vehicle[height]=<cm>&vehicle[width]=<cm>&vehicle[length]=<cm>&vehicle[axleCount]=<n>&vehicle[trailerCount]=<n>&apiKey=<key>
// Response: routes[0].sections[]  each with summary {length (metres), duration (seconds)} and a flexible-polyline string.
// Valhalla: POST /route with costing "truck" and costing_options.truck {weight (tonnes), height/width/length (metres), axle_count, hazmat}.
// A vehicle attribute that is not recorded is NOT sent and is reported back as missing — a route never pretends to know a vehicle's size.
import { typedFetch, ProviderError } from './http.ts'

export type Pt = { lat: number; lng: number }
export type VehicleRow = { gvwr_kg?: number | null; height_m?: number | null; axle_count?: number | null; hazmat?: boolean | null }
export type Plan = {
  provider: string; distance_km: number; duration_min: number; geometry: [number, number][]
  truck_aware: boolean
  vehicle_params_used: string[]; vehicle_params_missing: string[]
}

const num = (v: unknown): number | null => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) || n <= 0 ? null : n }

/** What we can say about the vehicle. width/length/trailer count are not recorded on vehicles, so they are always reported missing. */
export function vehicleParams(v: VehicleRow | null) {
  const used: string[] = []; const missing: string[] = []
  const weight = num(v?.gvwr_kg), height = num(v?.height_m), axles = num(v?.axle_count)
  ;(weight ? used : missing).push('gross weight'); (height ? used : missing).push('height'); (axles ? used : missing).push('axle count')
  missing.push('width', 'length')
  return {
    used, missing: v ? missing : ['gross weight', 'height', 'axle count', 'width', 'length'],
    here: { ...(weight ? { 'vehicle[grossWeight]': String(Math.round(weight)) } : {}), ...(height ? { 'vehicle[height]': String(Math.round(height * 100)) } : {}), ...(axles ? { 'vehicle[axleCount]': String(Math.round(axles)) } : {}) } as Record<string, string>,
    valhalla: { ...(weight ? { weight: weight / 1000 } : {}), ...(height ? { height } : {}), ...(axles ? { axle_count: Math.round(axles) } : {}), ...(v?.hazmat ? { hazmat: true } : {}) } as Record<string, unknown>,
  }
}

// HERE flexible polyline: https://github.com/heremaps/flexible-polyline . 6-bit chars, header = version then (precision | thirdDim<<4 | thirdDimPrecision<<7).
const FP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
export function decodeFlexible(s: string): [number, number][] {
  let i = 0
  const varint = (): number => { let r = 0, shift = 0, v: number; do { v = FP.indexOf(s[i++]); if (v < 0) throw new Error('bad polyline'); r += (v & 31) * 2 ** shift; shift += 5 } while (v & 32); return r }
  const signed = (): number => { const r = varint(); return r % 2 ? -(Math.floor(r / 2) + 1) : Math.floor(r / 2) }
  if (varint() !== 1) throw new Error('unsupported polyline version')
  const header = varint(); const precision = header & 15; const third = (header >> 4) & 7
  const f = 10 ** precision
  const out: [number, number][] = []; let lat = 0, lng = 0
  while (i < s.length) { lat += signed(); lng += signed(); if (third) signed(); out.push([lat / f, lng / f]) }
  return out
}
/** Google-style encoded polyline (Valhalla uses precision 6). */
export function decodeGoogle(str: string, precision: number): [number, number][] {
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

type Opts = { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> }

export async function here(key: string, pts: Pt[], v: VehicleRow | null, o: Opts = {}): Promise<Plan> {
  if (!key) throw new ProviderError('HERE_API_KEY is not configured on the server', 0, false)
  const vp = vehicleParams(v)
  const q = new URLSearchParams({ transportMode: 'truck', origin: `${pts[0].lat},${pts[0].lng}`, destination: `${pts[pts.length - 1].lat},${pts[pts.length - 1].lng}`, return: 'summary,polyline', ...vp.here })
  for (const p of pts.slice(1, -1)) q.append('via', `${p.lat},${p.lng}`)
  q.set('apiKey', key)
  const r = await typedFetch(`https://router.hereapi.com/v8/routes?${q}`, { fetchImpl: o.fetchImpl, sleep: o.sleep, timeoutMs: 12_000, headers: { Accept: 'application/json' } })
  if (r.status === 401 || r.status === 403) throw new ProviderError(`HERE rejected the API key (${r.status}). The platform administrator must check HERE_API_KEY.`, r.status, false)
  if (r.status === 429) throw new ProviderError('HERE rate limit reached; try again shortly.', 429, true)
  const j = r.json as { routes?: { sections?: { summary?: { length?: number; duration?: number }; polyline?: string }[] }[]; notices?: unknown; title?: string } | null
  const secs = j?.routes?.[0]?.sections
  if (!r.ok || !secs?.length) throw new ProviderError(r.status === 400 ? 'HERE could not route those points with this vehicle.' : `HERE answered ${r.status} without a route.`, r.status, r.status >= 500)
  let len = 0, dur = 0; const geometry: [number, number][] = []
  for (const s of secs) { len += s.summary?.length ?? 0; dur += s.summary?.duration ?? 0; if (s.polyline) geometry.push(...decodeFlexible(s.polyline)) }
  return { provider: 'here', distance_km: Math.round(len / 100) / 10, duration_min: Math.round(dur / 60), geometry, truck_aware: true, vehicle_params_used: vp.used, vehicle_params_missing: vp.missing }
}

export async function valhalla(base: string, pts: Pt[], v: VehicleRow | null, o: Opts = {}): Promise<Plan> {
  const vp = vehicleParams(v)
  const body = { locations: pts.map((p) => ({ lat: p.lat, lon: p.lng })), costing: 'truck', costing_options: { truck: vp.valhalla }, directions_options: { units: 'kilometers' } }
  const r = await typedFetch(`${base}/route`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), fetchImpl: o.fetchImpl, sleep: o.sleep, timeoutMs: 15_000 })
  const j = r.json as { trip?: { summary: { length: number; time: number }; legs: { shape: string }[] }; error?: string } | null
  if (!r.ok || !j?.trip) throw new ProviderError(j?.error || 'Valhalla could not route those points', r.status, r.status >= 500)
  return { provider: 'valhalla', distance_km: Math.round(j.trip.summary.length * 10) / 10, duration_min: Math.round(j.trip.summary.time / 60), geometry: j.trip.legs.flatMap((l) => decodeGoogle(l.shape, 6)), truck_aware: true, vehicle_params_used: [...vp.used, ...(v?.hazmat ? ['hazmat'] : [])], vehicle_params_missing: vp.missing }
}

export async function osrm(base: string, pts: Pt[], o: Opts = {}): Promise<Plan> {
  const coords = pts.map((p) => `${p.lng},${p.lat}`).join(';')
  const r = await typedFetch(`${base}/route/v1/driving/${coords}?overview=full&geometries=geojson`, { fetchImpl: o.fetchImpl, sleep: o.sleep, timeoutMs: 15_000 })
  const j = r.json as { code?: string; message?: string; routes?: { distance: number; duration: number; geometry: { coordinates: number[][] } }[] } | null
  if (!r.ok || j?.code !== 'Ok' || !j.routes?.length) throw new ProviderError(j?.message || 'OSRM could not route those points', r.status, r.status >= 500)
  const rt = j.routes[0]
  return { provider: 'osrm', distance_km: Math.round(rt.distance / 100) / 10, duration_min: Math.round(rt.duration / 60), geometry: rt.geometry.coordinates.map(([lng, lat]) => [lat, lng]), truck_aware: false, vehicle_params_used: [], vehicle_params_missing: [] }
}

export async function graphhopper(base: string, key: string, pts: Pt[], o: Opts = {}): Promise<Plan> {
  const q = pts.map((p) => `point=${p.lat},${p.lng}`).join('&')
  const r = await typedFetch(`${base}/route?${q}&profile=truck&points_encoded=false&key=${encodeURIComponent(key)}`, { fetchImpl: o.fetchImpl, sleep: o.sleep, timeoutMs: 15_000 })
  const j = r.json as { message?: string; paths?: { distance: number; time: number; points: { coordinates: number[][] } }[] } | null
  if (!r.ok || !j?.paths?.length) throw new ProviderError(j?.message || 'GraphHopper could not route those points', r.status, r.status >= 500)
  const p = j.paths[0]
  return { provider: 'graphhopper', distance_km: Math.round(p.distance / 100) / 10, duration_min: Math.round(p.time / 60000), geometry: p.points.coordinates.map(([lng, lat]) => [lat, lng]), truck_aware: false, vehicle_params_used: [], vehicle_params_missing: [] }
}
