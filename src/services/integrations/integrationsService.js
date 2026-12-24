import { from, rpc } from '../supabase/helpers.js'
import { requireSupabase } from '../supabase/client.js'
import { requireActiveOrg } from '../supabase/activeOrg.js'

// Provider catalogue + this organisation's connection state. Credentials never reach the browser: only status, kill switch and non-secret config.
export const listIntegrations = () => rpc('list_integrations', { p_org: requireActiveOrg() })
export const connectPlatformIntegration = (provider) => rpc('connect_platform_integration', { p_org: requireActiveOrg(), p_provider: provider }).then(() => true)
export const setIntegrationEnabled = (provider, enabled) => rpc('set_integration_enabled', { p_org: requireActiveOrg(), p_provider: provider, p_enabled: enabled }).then(() => true)
export const disconnectIntegration = (provider) => rpc('disconnect_integration', { p_org: requireActiveOrg(), p_provider: provider }).then(() => true)
export const listSyncRuns = (provider = null, limit = 20) => rpc('list_sync_runs', { p_org: requireActiveOrg(), p_provider: provider, p_limit: limit })

/** Which platform-level secrets are configured on the server (booleans only). Failure is not fatal: the page then says "unknown". */
export async function platformStatus() {
  const { data, error } = await requireSupabase().functions.invoke('integration-status', { body: { org_id: requireActiveOrg() } })
  if (error) throw new Error('Could not read the server configuration')
  return data
}

/** Starts the QuickBooks Online OAuth grant. The server builds the Intuit URL and signs the `state`; the browser just navigates to it. */
export async function startQuickBooksConnect() {
  const { data, error } = await requireSupabase().functions.invoke('qbo-connect', { body: { org_id: requireActiveOrg(), return_to: `${window.location.origin}/admin/settings` } })
  if (error || !data?.url) throw new Error(data?.error || 'Could not start the QuickBooks connection')
  return data.url
}

// QuickBooks: counts / problems come from an RPC (RLS-safe); pushes and catalogue calls run on the server with the stored token.
export const accountingOverview = () => rpc('accounting_overview', { p_org: requireActiveOrg(), p_provider: 'quickbooks' })
export const retryAccountingLink = (linkId) => rpc('retry_accounting_link', { p_org: requireActiveOrg(), p_link: linkId }).then(() => true)
async function qboCall(body) {
  const { data, error } = await requireSupabase().functions.invoke('qbo-sync', { body: { org_id: requireActiveOrg(), ...body } })
  if (error) {
    let msg = 'QuickBooks request failed'
    try { msg = (await error.context.json()).error || msg } catch { /* generic */ }
    throw new Error(msg)
  }
  return data
}
export const qboPush = () => qboCall({ action: 'push' })
export const qboCatalog = () => qboCall({ action: 'catalog' })
export const qboSaveMapping = (itemId, taxMap) => qboCall({ action: 'save_mapping', item_id: itemId, tax_map: taxMap }).then(() => true)
export const listRegionTaxCodes = (regionCode) => from('tax_codes').select('code, label, rate').eq('region_code', regionCode).order('code').then(({ data, error }) => { if (error) throw new Error('Could not load tax codes'); return data })
