const R = 6371008.8 // mean Earth radius in metres

export const toRad = (d) => (d * Math.PI) / 180

/** Great-circle distance in metres. */
export function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

/** Shortest distance (m) from point p to the polyline [[lat,lng],...] — used for route-deviation checks. */
export function distanceToPolyline(p, line) {
  if (!line?.length) return Infinity
  let best = Infinity
  const toXY = (q) => ({ x: toRad(q.lng) * Math.cos(toRad(p.lat)) * R, y: toRad(q.lat) * R })
  const P = toXY(p)
  for (let i = 0; i < line.length - 1; i++) {
    const A = toXY({ lat: line[i][0], lng: line[i][1] })
    const B = toXY({ lat: line[i + 1][0], lng: line[i + 1][1] })
    const dx = B.x - A.x
    const dy = B.y - A.y
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2))
    best = Math.min(best, Math.hypot(P.x - (A.x + t * dx), P.y - (A.y + t * dy)))
  }
  return best
}

export const validCoord = (lat, lng) =>
  Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === null || lng === null)

/** External turn-by-turn navigation (Android opens Google Maps / any maps app; others fall back to the web). */
export function navigationUrl(dest, origin) {
  const d = `${dest.lat},${dest.lng}`
  const o = origin ? `&origin=${origin.lat},${origin.lng}` : ''
  return `https://www.google.com/maps/dir/?api=1&destination=${d}${o}&travelmode=driving`
}
export function geoIntentUrl(dest, label = 'Destination') {
  return `geo:${dest.lat},${dest.lng}?q=${dest.lat},${dest.lng}(${encodeURIComponent(label)})`
}
