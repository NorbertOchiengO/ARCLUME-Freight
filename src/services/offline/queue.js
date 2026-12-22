import { getActiveOrgId } from '../supabase/activeOrg.js'
import { createQueue } from './queueCore.js'
import { idbStore, idbAvailable } from './idbStore.js'
import { requireSupabase } from '../supabase/client.js'
import { friendlyError } from '../../lib/errors.js'

const listeners = new Set()
export const onQueueChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }

export const queue = createQueue({
  store: idbStore,
  isOnline: () => navigator.onLine !== false,
  rpc: async (name, args) => {
    const { error } = await requireSupabase().rpc(name, args)
    if (error) throw friendlyError(error)
  },
  upload: async (bucket, path, blob) => {
    const { error } = await requireSupabase().storage.from(bucket).upload(path, blob, { upsert: true, contentType: blob.type || undefined })
    if (error) throw friendlyError(error)
  },
  onChange: () => listeners.forEach((fn) => fn()),
})

export const offlineSupported = idbAvailable

// ---- cached driver bundle (read-only copy of assignments/cargo/documents for offline viewing) --------------------------------
export const cacheBundle = (userId, bundle) => idbStore.put('cache', { key: `bundle:${userId}:${getActiveOrgId() || ''}`, savedAt: new Date().toISOString(), data: bundle }).catch(() => {})
export const readBundle = (userId) => idbStore.get('cache', `bundle:${userId}:${getActiveOrgId() || ''}`).catch(() => null)
export const clearOfflineData = async () => {
  for (const i of await idbStore.getAll('queue')) await queue.remove(i.id)
  for (const c of await idbStore.getAll('cache')) await idbStore.delete('cache', c.key)
}
