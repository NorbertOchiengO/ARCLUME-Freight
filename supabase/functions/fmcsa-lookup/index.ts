// FMCSA lookup by MC or USDOT number for a US organisation. Flow:
//  1. Caller must be staff of the organisation (organization_members, never the request) and the organisation's region must have the `fmcsa` feature.
//  2. The organisation must have turned FMCSA on (integration_connections) and not switched it off.
//  3. FMCSA_WEBKEY is a PLATFORM secret: it is read here and never returned, logged, stored or sent to the browser.
//  4. Results are cached per organisation for FMCSA_CACHE_HOURS (default 24) and stored append-only as authority_snapshots with their "as of" time.
//  Every adminClient() query below is filtered by org_id.
import { adminClient, HttpError, requireCaller, requireOrgRole } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { lookupFmcsa, normaliseNumber } from '../_shared/integrations/fmcsa.ts'
import { ProviderError, safeLog } from '../_shared/integrations/http.ts'
import { getConnection, recordRun } from '../_shared/integrations/store.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  const started = new Date()
  let failCtx: { orgId: string; connectionId: string } | null = null
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'POST only')
    const caller = await requireCaller(req)
    const body = await req.json()
    const ctx = await requireOrgRole(caller, body.org_id, ['super_admin', 'operations_manager', 'dispatcher', 'finance_officer'])
    const orgId = ctx.orgId
    const kind = body.kind === 'usdot' ? 'usdot' : body.kind === 'mc' ? 'mc' : null
    const value = normaliseNumber(body.value)
    if (!kind || !value) throw new HttpError(400, 'Enter an MC or USDOT number (digits only)')

    const admin = adminClient()
    const { data: org } = await admin.from('organizations').select('region_code').eq('id', orgId).maybeSingle()
    const { data: region } = await admin.from('region_profiles').select('features').eq('code', org?.region_code ?? '').maybeSingle()
    if (!(region?.features as Record<string, unknown> | null)?.fmcsa) throw new HttpError(409, 'FMCSA lookups are only available for US organisations')
    const conn = await getConnection(admin, orgId, 'fmcsa')
    if (!conn) throw new HttpError(409, 'FMCSA is not turned on for this organisation (Settings → Integrations)')
    if (!conn.enabled) throw new HttpError(409, 'FMCSA is switched off for this organisation')
    failCtx = { orgId, connectionId: conn.id }
    const webKey = Deno.env.get('FMCSA_WEBKEY')
    if (!webKey) throw new HttpError(501, 'FMCSA lookup is not configured on the server (the platform administrator must set FMCSA_WEBKEY)')

    let customerId: string | null = null
    if (body.customer_id) {
      const { data: c } = await admin.from('customers').select('id').eq('id', String(body.customer_id)).eq('org_id', orgId).maybeSingle()
      if (!c) throw new HttpError(404, 'Customer not found')
      customerId = c.id as string
    }

    // Per-organisation throttle (30 lookups a minute) so a loop in the browser cannot burn the platform's FMCSA allowance.
    const { count } = await admin.from('integration_sync_runs').select('id', { count: 'exact', head: true }).eq('org_id', orgId).eq('provider', 'fmcsa').gte('finished_at', new Date(Date.now() - 60_000).toISOString())
    if ((count ?? 0) >= 30) throw new HttpError(429, 'Too many lookups. Wait a minute and try again.')

    const ttlHours = Math.max(1, Number(Deno.env.get('FMCSA_CACHE_HOURS') ?? 24) || 24)
    const since = new Date(Date.now() - ttlHours * 3600_000).toISOString()
    const { data: cached } = await admin.from('authority_snapshots').select('*').eq('org_id', orgId).eq('lookup_kind', kind).eq('lookup_value', value).gte('fetched_at', since).order('fetched_at', { ascending: false }).limit(1).maybeSingle()
    if (cached) {
      if (customerId && cached.customer_id !== customerId) {
        // Same facts, attached to this customer; "as of" time is preserved.
        const { id: _id, ...copy } = cached as Record<string, unknown>
        const { data: ins } = await admin.from('authority_snapshots').insert({ ...copy, customer_id: customerId, fetched_by: caller.id }).select('*').single()
        return json(req, { snapshot: ins ?? cached, cached: true })
      }
      return json(req, { snapshot: cached, cached: true })
    }

    const result = await lookupFmcsa(webKey, { kind, value })
    const base = { org_id: orgId, customer_id: customerId, lookup_kind: kind, lookup_value: value, fetched_by: caller.id }
    const row = result.outcome === 'found'
      ? { ...base, outcome: 'found', ...result.carrier, authority_raw: result.authorityRaw }
      : { ...base, outcome: 'not_found' }
    const { data: snap, error } = await admin.from('authority_snapshots').insert(row).select('*').single()
    if (error) throw new HttpError(500, 'Could not save the lookup')
    await recordRun(admin, { orgId, connectionId: conn.id, provider: 'fmcsa', kind: 'lookup', startedAt: started, status: result.outcome === 'found' && result.authorityError ? 'partial' : 'ok', stats: { found: result.outcome === 'found' ? 1 : 0 }, error: result.outcome === 'found' ? result.authorityError : null })
    return json(req, { snapshot: snap, cached: false, authority_error: result.outcome === 'found' ? result.authorityError : null })
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    if (e instanceof ProviderError) {
      safeLog('fmcsa_lookup_failed', { status: e.status, message: e.message })
      // The failure is shown on the connection (Settings → Integrations); it never affects anything else.
      if (failCtx) { try { await recordRun(adminClient(), { orgId: failCtx.orgId, connectionId: failCtx.connectionId, provider: 'fmcsa', kind: 'lookup', startedAt: started, status: 'failed', error: e.message }) } catch { /* best effort */ } }
      return json(req, { error: e.message }, e.status === 401 || e.status === 400 ? 502 : e.status === 502 ? 502 : 503)
    }
    console.error(e)
    return json(req, { error: 'FMCSA lookup failed' }, 500)
  }
})
