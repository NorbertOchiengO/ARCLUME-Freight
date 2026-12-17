/* ARCLUME service worker — app shell only.
 * Caches the static shell (HTML + hashed JS/CSS/fonts/icons) so the driver app opens offline.
 * It NEVER caches API, auth, storage or Realtime traffic (Supabase origins, /functions, /rest, /auth): business data is cached
 * by the app itself in IndexedDB, under the signed-in user's id, and is cleared on request. Bump VERSION to invalidate. */
const VERSION = 'v1'
const SHELL = `arclume-shell-${VERSION}`
const RUNTIME = `arclume-assets-${VERSION}`

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon-192.png', '/favicon.svg'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, RUNTIME].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

const sameOrigin = (url) => url.origin === self.location.origin

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (!sameOrigin(url)) return // Supabase, map tiles, fonts CDNs: let the network handle them
  if (/^\/(rest|auth|storage|functions|realtime)\//.test(url.pathname)) return

  // Navigations: network first, fall back to the cached shell so SPA routes open offline.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(SHELL).then((c) => c.put('/', copy)); return res }).catch(() => caches.match('/')))
    return
  }
  // Hashed build assets & icons: cache first.
  if (/^\/(assets\/|icon-|favicon|manifest)/.test(url.pathname)) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(RUNTIME).then((c) => c.put(req, copy)) } return res })))
  }
})
