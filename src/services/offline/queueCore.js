// Offline action queue — pure logic (storage, network and RPC are injected so it can be unit-tested).
//
// Guarantees:
//  * Items replay in the order they were created.
//  * Every item carries client-generated idempotency keys in its args (client_event_id, client_submission_id, client_id …),
//    and the database ignores replays — a retry after a half-finished sync can never create a duplicate record.
//  * A network failure stops the flush and keeps the item queued. A business-rule rejection (e.g. "journey not active")
//    marks the item FAILED so it is visible to the driver and never blocks the rest of the queue.
//  * Queued items are shown as "waiting to sync" — never as confirmed server records.

export const isNetworkError = (e) => Boolean(e && (e.isNetwork || /offline|unreachable|Failed to fetch|NetworkError|Load failed/i.test(e.message || '')))

export function createQueue({ store, rpc, upload, isOnline = () => true, now = () => new Date().toISOString(), uuid = () => crypto.randomUUID(), onChange = () => {} }) {
  let flushing = null

  async function list() {
    const items = await store.getAll('queue')
    return items.sort((a, b) => a.seq - b.seq)
  }

  async function enqueue({ name, args, label, uploads = [] }) {
    const existing = await store.getAll('queue')
    const seq = existing.reduce((m, i) => Math.max(m, i.seq), 0) + 1
    const item = { id: uuid(), seq, name, args, label: label || name, status: 'pending', attempts: 0, error: null, createdAt: now(),
      uploads: uploads.map((u) => ({ blobKey: u.blobKey || uuid(), bucket: u.bucket, path: u.path, done: false })) }
    for (let i = 0; i < uploads.length; i++) if (uploads[i].blob) await store.put('blobs', { key: item.uploads[i].blobKey, blob: uploads[i].blob })
    await store.put('queue', item)
    onChange()
    return item
  }

  async function runItem(item) {
    for (const u of item.uploads) {
      if (u.done) continue
      const rec = await store.get('blobs', u.blobKey)
      if (!rec) throw Object.assign(new Error('The attached file is no longer available on this device.'), { fatal: true })
      await upload(u.bucket, u.path, rec.blob)
      u.done = true
      await store.put('queue', item)
    }
    await rpc(item.name, item.args)
    for (const u of item.uploads) await store.delete('blobs', u.blobKey)
    await store.delete('queue', item.id)
  }

  async function flush() {
    if (flushing) return flushing
    flushing = (async () => {
      const result = { synced: 0, failed: 0, remaining: 0, stoppedOffline: false }
      try {
        if (!isOnline()) { result.stoppedOffline = true; return result }
        for (const item of await list()) {
          if (item.status === 'failed') continue
          item.attempts += 1
          try {
            await runItem(item)
            result.synced += 1
          } catch (e) {
            if (isNetworkError(e) && !e.fatal) { await store.put('queue', item); result.stoppedOffline = true; break }
            item.status = 'failed'
            item.error = e.message || 'Rejected by the server'
            await store.put('queue', item)
            result.failed += 1
          }
        }
      } finally {
        result.remaining = (await list()).filter((i) => i.status === 'pending').length
        flushing = null
        onChange()
      }
      return result
    })()
    return flushing
  }

  async function remove(id) {
    const item = (await store.getAll('queue')).find((i) => i.id === id)
    if (item) for (const u of item.uploads) await store.delete('blobs', u.blobKey)
    await store.delete('queue', id)
    onChange()
  }
  async function retry(id) {
    const item = (await store.getAll('queue')).find((i) => i.id === id)
    if (item) { item.status = 'pending'; item.error = null; await store.put('queue', item); onChange() }
  }

  return { enqueue, flush, list, remove, retry }
}

/** Minimal in-memory store used by tests (same interface as the IndexedDB store). */
export function memoryStore() {
  const data = { queue: new Map(), blobs: new Map(), cache: new Map() }
  const keyOf = (s, v) => (s === 'queue' ? v.id : v.key)
  return {
    async put(s, v) { data[s].set(keyOf(s, v), structuredClone ? structuredClone(v) : { ...v }) },
    async get(s, k) { return data[s].get(k) },
    async getAll(s) { return [...data[s].values()].map((v) => ({ ...v })) },
    async delete(s, k) { data[s].delete(k) },
  }
}
