// IndexedDB-backed store for the offline queue, cached driver data and queued photo/signature blobs.
const DB_NAME = 'arclume-offline'
const STORES = { queue: 'id', blobs: 'key', cache: 'key' }
let dbPromise

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => { for (const [name, keyPath] of Object.entries(STORES)) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath }) }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}
async function tx(storeName, mode, fn) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode)
    const r = fn(t.objectStore(storeName))
    t.oncomplete = () => resolve(r?.result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}

export const idbStore = {
  put: (s, v) => tx(s, 'readwrite', (o) => o.put(v)),
  get: (s, k) => tx(s, 'readonly', (o) => o.get(k)),
  getAll: (s) => tx(s, 'readonly', (o) => o.getAll()).then((r) => r || []),
  delete: (s, k) => tx(s, 'readwrite', (o) => o.delete(k)),
}
export const idbAvailable = () => typeof indexedDB !== 'undefined'
