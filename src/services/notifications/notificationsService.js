import { from, rpc, unwrap } from '../supabase/helpers.js'
import { requireSupabase } from '../supabase/client.js'

export const listNotifications = (limit = 50) => unwrap(from('notifications').select('*').order('created_at', { ascending: false }).limit(limit))
export const unreadCount = async () => {
  const { count, error } = await requireSupabase().from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
  if (error) return 0
  return count || 0
}
export const markRead = (ids) => rpc('mark_notifications_read', { p_ids: ids || null })

/** Realtime in-app notifications for the signed-in user (RLS limits rows to their own). */
export function subscribeNotifications(userId, onInsert) {
  const sb = requireSupabase()
  const ch = sb.channel(`notif-${userId}-${crypto.randomUUID()}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (p) => onInsert?.(p.new))
    .subscribe()
  return () => sb.removeChannel(ch)
}
