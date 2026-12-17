// Foreground GPS tracker for an authorised, in-progress trip.
//
// HONEST LIMITS: browsers only deliver position updates while the page is visible / the screen is on. Android may pause the tab
// when the phone is locked or the app is backgrounded. We therefore (1) tell the driver tracking is active, (2) request a screen
// wake-lock where supported, (3) buffer points offline and flush them later, and (4) always keep the event-based journey log
// (checkpoints, arrival, etc.) as the dependable fallback. Gaps in the track are visible to dispatch via "last update".
import { rpc } from '../supabase/helpers.js'
import { haversine } from '../../lib/geo.js'

const BUFFER_KEY = 'arclume-gps-buffer'
const MAX_BUFFER = 600

export const geolocationSupported = () => typeof navigator !== 'undefined' && 'geolocation' in navigator

function loadBuffer() {
  try { return JSON.parse(localStorage.getItem(BUFFER_KEY) || '{}') } catch { return {} }
}
function saveBuffer(b) {
  try { localStorage.setItem(BUFFER_KEY, JSON.stringify(b)) } catch { /* storage may be full/blocked */ }
}

export function createGpsTracker({ tripId, intervalSeconds = 30, minDistanceM = 25, onStatus }) {
  let watchId = null
  let flushTimer = null
  let wakeLock = null
  let last = null // last point accepted into the buffer
  let state = { active: false, lastFix: null, lastSent: null, pending: 0, error: null, permission: 'unknown' }
  const emit = (patch) => { state = { ...state, ...patch }; onStatus?.(state) }

  const pendingFor = () => (loadBuffer()[tripId] || [])

  function accept(pos) {
    const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, speed: pos.coords.speed ?? null, heading: pos.coords.heading ?? null,
      recorded_at: new Date(pos.timestamp || Date.now()).toISOString() }
    emit({ lastFix: p.recorded_at, error: null })
    // avoid unnecessary writes: respect both the time interval and a minimum movement (still send a heartbeat every 3 intervals)
    if (last) {
      const dt = (new Date(p.recorded_at) - new Date(last.recorded_at)) / 1000
      const dist = haversine(last, p)
      if (dt < intervalSeconds) return
      if (dist < minDistanceM && dt < intervalSeconds * 3) return
    }
    if (p.accuracy && p.accuracy > 500) return // useless fix (cell-tower level)
    last = p
    const buf = loadBuffer()
    const arr = buf[tripId] || []
    arr.push(p)
    buf[tripId] = arr.slice(-MAX_BUFFER)
    saveBuffer(buf)
    emit({ pending: buf[tripId].length })
  }

  async function flush() {
    const buf = loadBuffer()
    const arr = buf[tripId] || []
    if (!arr.length || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
    const batch = arr.slice(0, 100)
    try {
      await rpc('record_gps', { p_trip: tripId, p_points: batch })
      const fresh = loadBuffer()
      fresh[tripId] = (fresh[tripId] || []).slice(batch.length)
      saveBuffer(fresh)
      emit({ lastSent: new Date().toISOString(), pending: fresh[tripId].length, error: null })
    } catch (e) {
      // A trip that is no longer in progress means tracking must stop; anything else is retried next tick.
      if (/only recorded during an active journey|not assigned/i.test(e.message)) { stop(); emit({ error: 'Tracking stopped: the journey is no longer active.' }) }
      else emit({ error: e.isNetwork ? null : e.message })
    }
  }

  async function holdWakeLock() {
    try { if ('wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener?.('release', () => { wakeLock = null }) } } catch { /* optional */ }
  }
  const onVisibility = () => { if (document.visibilityState === 'visible' && state.active) { if (!wakeLock) holdWakeLock(); flush() } }

  function start() {
    if (!geolocationSupported()) { emit({ error: 'This device does not support location tracking. Use the journey log instead.', permission: 'unsupported' }); return false }
    if (watchId !== null) return true
    watchId = navigator.geolocation.watchPosition(
      accept,
      (err) => emit({ error: err.code === 1 ? 'Location permission was denied. Live tracking is off — use checkpoints instead.' : 'Waiting for a GPS fix…', permission: err.code === 1 ? 'denied' : state.permission }),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 },
    )
    flushTimer = setInterval(flush, Math.max(15, intervalSeconds) * 1000)
    window.addEventListener('online', flush)
    document.addEventListener('visibilitychange', onVisibility)
    holdWakeLock()
    emit({ active: true, pending: pendingFor().length, permission: 'granted' })
    return true
  }

  function stop() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId)
    watchId = null
    clearInterval(flushTimer)
    window.removeEventListener('online', flush)
    document.removeEventListener('visibilitychange', onVisibility)
    try { wakeLock?.release() } catch { /* noop */ }
    wakeLock = null
    emit({ active: false })
  }

  return { start, stop, flush, getState: () => state }
}

/** One-off position for events (checkpoint, arrival…). Resolves null when unavailable — callers must still save the event. */
export function currentPosition(timeout = 8000) {
  if (!geolocationSupported()) return Promise.resolve(null)
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout, maximumAge: 20000 },
    )
  })
}
