// Which platform-level secrets are configured on this deployment (booleans only), so Settings → Integrations can say
// "Not configured by the platform administrator" instead of failing later. Requires an organisation admin; reveals no values.
import { adminClient, HttpError, requireCaller, requireOrgRole } from '../_shared/auth.ts'
import { corsHeaders, json } from '../_shared/cors.ts'
import { platformSecretsPresent } from '../_shared/integrations/store.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(req) })
  try {
    const caller = await requireCaller(req)
    const { org_id } = await req.json()
    await requireOrgRole(caller, org_id, ['super_admin', 'operations_manager'])
    const { data: providers } = await adminClient().from('integration_providers').select('provider, platform_secrets')
    const out: Record<string, { configured: boolean; missing: string[] }> = {}
    for (const p of providers ?? []) {
      const names = (p.platform_secrets ?? []) as string[]
      const present = platformSecretsPresent(names)
      out[p.provider as string] = { configured: names.every((n) => present[n]), missing: names.filter((n) => !present[n]) }
    }
    return json(req, { platform: out, encryption_key: !!Deno.env.get('INTEGRATION_ENC_KEY') })
  } catch (e) {
    if (e instanceof HttpError) return json(req, { error: e.message }, e.status)
    console.error(e)
    return json(req, { error: 'Could not read integration status' }, 500)
  }
})
