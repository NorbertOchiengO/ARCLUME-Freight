// Server-side access to integration_* tables with the SERVICE ROLE (bypasses RLS). Therefore:
//  - callers must already have verified the caller's authority for `orgId` (requireOrgRole) or be a trusted scheduler;
//  - every query below filters by org_id, and secret rows are decrypted with the org id as additional authenticated data.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4'
import { decryptJson, encryptJson, importKey } from './crypto.ts'
import { redact } from './http.ts'

export type Connection = { id: string; org_id: string; provider: string; status: string; enabled: boolean; config: Record<string, unknown>; secret_ref: string | null; last_sync_at: string | null }

export async function getConnection(admin: SupabaseClient, orgId: string, provider: string): Promise<Connection | null> {
  const { data } = await admin.from('integration_connections').select('id, org_id, provider, status, enabled, config, secret_ref, last_sync_at').eq('org_id', orgId).eq('provider', provider).maybeSingle()
  return (data as Connection | null) ?? null
}

/** Creates or replaces the credential blob for a connection and returns the secret id. Replaces the old secret row (rotation). */
export async function saveSecrets(admin: SupabaseClient, orgId: string, secrets: Record<string, unknown>, existingRef?: string | null): Promise<string> {
  const key = await importKey(Deno.env.get('INTEGRATION_ENC_KEY'))
  const { ciphertext, iv } = await encryptJson(key, secrets, orgId)
  if (existingRef) {
    const { error } = await admin.from('integration_secrets').update({ ciphertext, iv, rotated_at: new Date().toISOString() }).eq('id', existingRef).eq('org_id', orgId)
    if (error) throw new Error('Could not store credentials')
    return existingRef
  }
  const { data, error } = await admin.from('integration_secrets').insert({ org_id: orgId, ciphertext, iv }).select('id').single()
  if (error || !data) throw new Error('Could not store credentials')
  return data.id as string
}

export async function readSecrets(admin: SupabaseClient, orgId: string, ref: string | null): Promise<Record<string, unknown>> {
  if (!ref) return {}
  const { data } = await admin.from('integration_secrets').select('ciphertext, iv').eq('id', ref).eq('org_id', orgId).maybeSingle()
  if (!data) throw new Error('Stored credentials were not found; reconnect the integration')
  const key = await importKey(Deno.env.get('INTEGRATION_ENC_KEY'))
  return decryptJson(key, data.ciphertext as string, data.iv as string, orgId)
}

export async function upsertConnection(admin: SupabaseClient, orgId: string, provider: string, patch: { status?: string; config?: Record<string, unknown>; secret_ref?: string | null; created_by?: string | null; last_error?: string | null; last_sync_at?: string | null }): Promise<Connection> {
  const existing = await getConnection(admin, orgId, provider)
  if (existing) {
    const { data, error } = await admin.from('integration_connections').update(patch).eq('id', existing.id).eq('org_id', orgId).select('id, org_id, provider, status, enabled, config, secret_ref, last_sync_at').single()
    if (error) throw new Error('Could not update the connection')
    return data as Connection
  }
  const { data, error } = await admin.from('integration_connections').insert({ org_id: orgId, provider, ...patch }).select('id, org_id, provider, status, enabled, config, secret_ref, last_sync_at').single()
  if (error) throw new Error('Could not create the connection')
  return data as Connection
}

/** Records one finished run (append-only) and mirrors the outcome on the connection. `error` is redacted before it is stored. */
export async function recordRun(admin: SupabaseClient, run: { orgId: string; connectionId: string | null; provider: string; kind: string; startedAt: Date; status: 'ok' | 'partial' | 'failed'; stats?: Record<string, number>; error?: string | null }): Promise<void> {
  const error = run.error ? redact(run.error).slice(0, 500) : null
  await admin.from('integration_sync_runs').insert({ org_id: run.orgId, connection_id: run.connectionId, provider: run.provider, kind: run.kind, started_at: run.startedAt.toISOString(), status: run.status, stats: run.stats ?? {}, error })
  if (run.connectionId) {
    await admin.from('integration_connections').update({ last_error: error, last_sync_at: new Date().toISOString(), ...(run.status === 'failed' ? { status: 'error' } : run.status === 'ok' ? { status: 'connected' } : {}) }).eq('id', run.connectionId).eq('org_id', run.orgId)
  }
}

/** Platform secrets present on this server (names only, never values): lets the UI say "not configured by the platform administrator". */
export function platformSecretsPresent(names: string[]): Record<string, boolean> {
  return Object.fromEntries(names.map((n) => [n, !!Deno.env.get(n)]))
}
