import { from, unwrap } from '../supabase/helpers.js'

export const listSettings = async () => {
  const rows = await unwrap(from('system_settings').select('*'))
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}
export const saveSetting = (key, value) => unwrap(from('system_settings').update({ value }).eq('key', key).select().single())
export const listStaff = () => unwrap(from('profiles').select('*').neq('role', 'customer').order('full_name'))
export const setRole = (id, role) => unwrap(from('profiles').update({ role }).eq('id', id).select().single())
export const setActive = (id, is_active) => unwrap(from('profiles').update({ is_active }).eq('id', id).select().single())
export const listAudit = ({ table, limit = 100 } = {}) => {
  let q = from('audit_logs').select('*, profiles!actor_id(full_name)').order('created_at', { ascending: false }).limit(limit)
  if (table) q = q.eq('table_name', table)
  return unwrap(q)
}
