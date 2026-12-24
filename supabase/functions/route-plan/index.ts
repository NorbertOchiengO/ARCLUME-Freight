// Routing adapter. The browser never calls a routing server directly, so the provider's usage policy and API key stay here.
// Secrets:  ROUTING_PROVIDER = here | osrm | valhalla | graphhopper
//           here:        HERE_API_KEY            (no base URL; https://router.hereapi.com/v8)
//           others:      ROUTING_BASE_URL (+ ROUTING_API_KEY for graphhopper)
// There is deliberately NO default endpoint for self-hosted providers: public demo servers are not licensed for production traffic.
// Request: { org_id, points:[{lat,lng}...], vehicle_id?, from_vehicle_position?: true }
//  - vehicle_id: the vehicle's recorded gross weight, height and axle count are sent to truck-aware providers (read for THIS org only).
//  - from_vehicle_position: also computes the empty "deadhead" leg from the vehicle's last recorded GPS position to the first point.
import { adminClient, HttpError, requireCaller, requireOrgRole } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { ProviderError, safeLog } from '../_shared/integrations/http.ts'
import { getConnection, recordRun } from '../_shared/integrations/store.ts'
import { graphhopper, here, osrm, valhalla } from '../_shared/integrations/routing.ts'
import type { Plan, Pt, VehicleRow } from '../_shared/integrations/routing.ts'

const valid = (p: Pt) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  const started = new Date()
  let failCtx: { orgId: string; connectionId: string } | null = null
  try {
    const caller = await requireCaller(req)
    const body = await req.json()
    const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager', 'dispatcher'])
    const orgId = ctx.orgId
    const points = body.points
    if (!Array.isArray(points) || points.length < 2 || points.length > 25) throw new HttpError(400, 'Provide between 2 and 25 points')
    const pts: Pt[] = points.map((p: Pt) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
    if (pts.some((p) => !valid(p))) throw new HttpError(400, 'Invalid coordinates')

    const admin = adminClient()
    let vehicle: (VehicleRow & { id: string }) | null = null
    if (body.vehicle_id) {
      const { data } = await admin.from('vehicles').select('id, gvwr_kg, height_m, axle_count, hazmat').eq('id', String(body.vehicle_id)).eq('org_id', orgId).maybeSingle()
      if (!data) throw new HttpError(404, 'Vehicle not found')
      vehicle = data as VehicleRow & { id: string }
    }

    const provider = Deno.env.get('ROUTING_PROVIDER'); const base = (Deno.env.get('ROUTING_BASE_URL') ?? '').replace(/\/$/, '')
    if (!provider) return json(req, { error: 'No routing provider is configured on the server' }, 501) // client falls back to a labelled estimate
    let connId: string | null = null
    if (provider === 'here') {
      const conn = await getConnection(admin, orgId, 'here')
      if (!conn) return json(req, { error: 'HERE routing is not turned on for this organisation (Settings → Integrations)' }, 501)
      if (!conn.enabled) return json(req, { error: 'HERE routing is switched off for this organisation' }, 501)
      connId = conn.id; failCtx = { orgId, connectionId: conn.id }
    } else if (!base) return json(req, { error: 'ROUTING_BASE_URL is not configured on the server' }, 501)

    const run = (p: Pt[]): Promise<Plan> => provider === 'here' ? here(Deno.env.get('HERE_API_KEY') ?? '', p, vehicle)
      : provider === 'valhalla' ? valhalla(base, p, vehicle) : provider === 'osrm' ? osrm(base, p)
      : provider === 'graphhopper' ? graphhopper(base, Deno.env.get('ROUTING_API_KEY') ?? '', p)
      : Promise.reject(new HttpError(500, `Unknown ROUTING_PROVIDER "${provider}"`))
    const plan = await run(pts)

    // Which truck restrictions does this region's data cover? Wording only; no law is encoded here.
    const { data: org } = await admin.from('organizations').select('region_code').eq('id', orgId).maybeSingle()
    const { data: reg } = await admin.from('region_profiles').select('features').eq('code', org?.region_code ?? '').maybeSingle()
    const cov = (reg?.features as Record<string, unknown> | null)?.here_truck_restrictions
    let restrictions_note: string | null = null
    if (provider === 'here') restrictions_note = cov === 'full' ? null : cov === 'none' ? 'HERE lists no truck-restriction data for this region: the route is computed WITHOUT truck restrictions (bridge heights, weight limits, truck bans).' : 'Truck-restriction coverage for this region has not been confirmed: check the route before dispatch.'
    else if (!plan.truck_aware) restrictions_note = `${plan.provider} is not truck-aware here: the route ignores vehicle size and weight.`

    let deadhead: Record<string, unknown> | null = null
    if (body.from_vehicle_position) {
      if (!vehicle) throw new HttpError(400, 'Choose a vehicle to start the deadhead leg from')
      const { data: pos } = await admin.from('gps_locations').select('lat, lng, recorded_at').eq('org_id', orgId).eq('vehicle_id', vehicle.id).order('recorded_at', { ascending: false }).limit(1).maybeSingle()
      if (!pos) deadhead = { available: false, reason: 'No GPS position has been recorded for this vehicle yet.' }
      else {
        const leg = await run([{ lat: pos.lat as number, lng: pos.lng as number }, pts[0]])
        deadhead = { available: true, distance_km: leg.distance_km, duration_min: leg.duration_min, position_as_of: pos.recorded_at, note: 'From the last recorded GPS position (an app-reported fix, not live tracking).' }
      }
    }

    if (connId) await recordRun(admin, { orgId, connectionId: connId, provider: 'here', kind: 'route', startedAt: started, status: 'ok', stats: { points: pts.length, truck_params: plan.vehicle_params_used.length } })
    return json(req, { ...plan, restrictions_note, deadhead })
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    if (e instanceof ProviderError) {
      safeLog('route_plan_failed', { status: e.status, message: e.message })
      if (failCtx) { try { await recordRun(adminClient(), { orgId: failCtx.orgId, connectionId: failCtx.connectionId, provider: 'here', kind: 'route', startedAt: started, status: 'failed', error: e.message }) } catch { /* best effort */ } }
      return json(req, { error: e.message }, 502)
    }
    console.error(e)
    return json(req, { error: 'Routing failed' }, 502)
  }
})
