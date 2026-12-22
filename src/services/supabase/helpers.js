import { requireSupabase } from './client.js'
import { friendlyError } from '../../lib/errors.js'
import { requireActiveOrg } from './activeOrg.js'

/** Await a supabase-js builder, throw a friendly Error on failure, return `data`. */
export async function unwrap(builder) {
  const { data, error } = await builder
  if (error) throw friendlyError(error)
  return data
}

/** Same but also returns count (for paged queries). */
export async function unwrapWithCount(builder) {
  const { data, error, count } = await builder
  if (error) throw friendlyError(error)
  return { data: data ?? [], count: count ?? 0 }
}

export function rpc(name, args = {}) {
  return unwrap(requireSupabase().rpc(name, args))
}

export function from(table) {
  return requireSupabase().from(table)
}

const withOrg = (rows, org) => (Array.isArray(rows) ? rows.map((r) => ({ ...r, org_id: org })) : { ...rows, org_id: org })

/**
 * Table access scoped to the active organisation: reads, updates and deletes add `org_id = <active>`,
 * inserts and upserts stamp it. A UX convenience and a second lock; RLS is the real boundary, and a
 * dispatcher who belongs to two organisations would otherwise see both mixed together.
 * Use plain `from()` only for global tables (profiles, licence_categories, notifications, organizations).
 */
export function fromOrg(table) {
  const q = requireSupabase().from(table)
  const org = requireActiveOrg()
  return {
    select: (...a) => q.select(...a).eq('org_id', org),
    insert: (rows, ...a) => q.insert(withOrg(rows, org), ...a),
    upsert: (rows, ...a) => q.upsert(withOrg(rows, org), ...a),
    update: (...a) => q.update(...a).eq('org_id', org),
    delete: (...a) => q.delete(...a).eq('org_id', org),
  }
}

/** Storage path inside the active organisation's folder: <org_id>/<user_id>/<name> (Storage policies require it). */
export const ownPath = (userId, name) => `${requireActiveOrg()}/${userId}/${name}`

/** Strip undefined and convert '' to null for DB writes. */
export function clean(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue
    out[k] = v === '' ? null : v
  }
  return out
}

/** PostgREST `ilike` search over several columns. */
export function orSearch(columns, term) {
  const t = String(term || '').trim().replace(/[%,()]/g, ' ')
  if (!t) return null
  return columns.map((c) => `${c}.ilike.%${t}%`).join(',')
}

export function range(page, pageSize) {
  const from = (page - 1) * pageSize
  return [from, from + pageSize - 1]
}
