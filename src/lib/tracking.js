import { getRegion } from './region.js'
import { demoShipments } from '../data/demoShipments.js'
import { env } from './env.js'
import { isSupabaseConfigured } from '../services/supabase/client.js'
import { DEMO_REFERENCE_PATTERN, normaliseReference } from './validation.js'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const fmt = (iso) => (iso ? new Date(iso).toLocaleString(getRegion()?.locale || undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')

/** Customer-safe RPC payload -> the shape the result panel renders. Only fields the database chose to expose are used. */
function fromLive(d) {
  const done = ['delivered', 'cancelled', 'partially_delivered', 'failed_delivery'].includes(d.status_code)
  const ms = (d.milestones || []).map((m, i, all) => ({ label: m.label, detail: m.detail, time: fmt(m.at), state: !done && i === all.length - 1 ? 'current' : 'done' }))
  if (!done && d.estimated_arrival) ms.push({ label: 'Estimated arrival', detail: 'Subject to traffic and operations', time: fmt(d.estimated_arrival), state: 'pending' })
  return { reference: d.reference, origin: d.origin, destination: d.destination, status: d.status, note: d.public_note, updated: fmt(d.updated_at), milestones: ms, demo: false }
}

/**
 * Looks up a shipment.
 * Resolves { outcome: 'found', shipment } | { outcome: 'not_found' } | { outcome: 'code_required' } | { outcome: 'error', message }.
 * Live references go to the database's customer-safe RPC (rate limited server-side). Legacy ARF-NNNN references only resolve
 * against the fictional demo data, and only while VITE_ENABLE_DEMO_TRACKING is on — they are labelled DEMO.
 */
export async function lookupShipment(input, code) {
  const ref = normaliseReference(input)
  if (DEMO_REFERENCE_PATTERN.test(ref)) {
    if (!env.demoTracking) return { outcome: 'not_found' }
    await wait(500)
    const hit = demoShipments.find((s) => s.reference === ref)
    return hit ? { outcome: 'found', shipment: { ...hit, demo: true } } : { outcome: 'not_found' }
  }
  if (!isSupabaseConfigured) return { outcome: 'error', message: 'Live tracking is not available right now. Please contact us.' }
  try {
    const { publicTrack } = await import('../services/tracking/trackingService.js')
    const d = await publicTrack(ref, code)
    if (d?.found) return { outcome: 'found', shipment: fromLive(d) }
    if (d?.reason === 'code_required') return { outcome: 'code_required' }
    return { outcome: 'not_found' }
  } catch (e) {
    return { outcome: 'error', message: e.message }
  }
}
