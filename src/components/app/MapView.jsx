import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { env } from '../../lib/env.js'

/**
 * Thin Leaflet wrapper. markers: [{id,lat,lng,label,tone,html,onClick}], line: [[lat,lng],...], onMapClick({lat,lng}).
 * Tiles come from VITE_TILE_URL (default OSM standard tiles — fine for low-volume dev; use a licensed provider in production).
 */
const TONES = { navy: '#14263d', orange: '#f28c28', green: '#15803d', red: '#b91c1c', blue: '#1d4ed8', slate: '#64748b' }
const icon = (tone = 'navy', text = '') => L.divIcon({
  className: '',
  html: `<span style="display:grid;place-items:center;width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${TONES[tone] || tone};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"><span style="transform:rotate(45deg);color:#fff;font:700 11px Inter,sans-serif">${text}</span></span>`,
  iconSize: [28, 28], iconAnchor: [14, 28], popupAnchor: [0, -26],
})
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export default function MapView({ markers = [], line, onMapClick, height = 420, center = [52.5, -1.5], zoom = 6, fit = true, className = '', ariaLabel = 'Map' }) {
  const el = useRef(null)
  const map = useRef(null)
  const layer = useRef(null)
  const clickRef = useRef(onMapClick)
  clickRef.current = onMapClick

  useEffect(() => {
    map.current = L.map(el.current, { center, zoom, scrollWheelZoom: true })
    L.tileLayer(env.tileUrl, { attribution: env.attribution, maxZoom: 19 }).addTo(map.current)
    layer.current = L.layerGroup().addTo(map.current)
    map.current.on('click', (e) => clickRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng }))
    const ro = new ResizeObserver(() => map.current?.invalidateSize())
    ro.observe(el.current)
    return () => { ro.disconnect(); map.current.remove(); map.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const m = map.current; if (!m) return
    layer.current.clearLayers()
    const pts = []
    markers.filter((k) => Number.isFinite(k.lat) && Number.isFinite(k.lng)).forEach((k) => {
      const mk = L.marker([k.lat, k.lng], { icon: icon(k.tone, k.text), title: k.label || '', keyboard: true }).addTo(layer.current)
      if (k.label || k.html) mk.bindPopup(k.html || `<strong>${esc(k.label)}</strong>`)
      if (k.onClick) mk.on('click', () => k.onClick(k))
      pts.push([k.lat, k.lng])
    })
    if (line?.length > 1) { L.polyline(line, { color: '#f28c28', weight: 4, opacity: 0.85 }).addTo(layer.current); pts.push(...line) }
    if (fit && pts.length) m.fitBounds(pts, { padding: [40, 40], maxZoom: 13 })
  }, [markers, line, fit])

  return <div ref={el} role="region" aria-label={ariaLabel} style={{ height }} className={`z-0 w-full overflow-hidden rounded-sm border border-line ${className}`} />
}
