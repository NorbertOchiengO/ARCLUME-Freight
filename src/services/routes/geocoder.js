import { env } from '../../lib/env.js'

export const geocodingEnabled = Boolean(env.geocoderUrl)

/** Nominatim-compatible search. Only call on explicit user action (never per-keystroke) to respect usage policies. */
export async function searchPlace(query) {
  if (!geocodingEnabled) throw Object.assign(new Error('Place search is not configured. Click the map to set a location instead.'), { friendly: true })
  const url = `${env.geocoderUrl.replace(/\/$/, '')}/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw Object.assign(new Error('Place search failed. Try again or click the map.'), { friendly: true })
  const rows = await res.json()
  return rows.map((r) => ({ name: r.display_name, lat: Number(r.lat), lng: Number(r.lon) }))
}
