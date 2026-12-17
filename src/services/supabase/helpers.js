import { requireSupabase } from './client.js'
import { friendlyError } from '../../lib/errors.js'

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
