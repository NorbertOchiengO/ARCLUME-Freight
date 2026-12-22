import { getRegion } from './region.js'
import { kgToDisplay, kmToDisplay, distanceUnit, weightUnit } from './units.js'

// Locale and units come from the active organisation's region profile (lib/region.js). Before it is loaded the browser locale is used.
// Dates are shown in the viewer's time zone (the database stores timestamptz); organisation time zones matter for day boundaries in the database.
const locale = () => getRegion()?.locale || undefined

export const fmtDate = (v, opts) => (v ? new Date(v).toLocaleDateString(locale(), { day: '2-digit', month: 'short', year: 'numeric', ...opts }) : '—')
export const fmtTime = (v) => (v ? new Date(v).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '—')
export const fmtDateTime = (v) => (v ? `${fmtDate(v)}, ${fmtTime(v)}` : '—')

export function fmtRelative(v) {
  if (!v) return '—'
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000)
  const abs = Math.abs(s)
  const unit = abs < 60 ? [abs, 's'] : abs < 3600 ? [Math.round(abs / 60), 'm'] : abs < 86400 ? [Math.round(abs / 3600), 'h'] : [Math.round(abs / 86400), 'd']
  return s >= 0 ? `${unit[0]}${unit[1]} ago` : `in ${unit[0]}${unit[1]}`
}

/** `currency` (ISO) should be passed for stored documents (an invoice keeps the currency it was issued in); otherwise the region's currency is used. */
export function fmtMoney(n, currency) {
  if (n === null || n === undefined || n === '') return '—'
  const cur = currency || getRegion()?.currency_code
  if (!cur) return new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n))
  return new Intl.NumberFormat(locale(), { style: 'currency', currency: cur }).format(Number(n))
}
export const fmtNumber = (n, d = 0) => (n === null || n === undefined ? '—' : Number(n).toLocaleString(locale(), { maximumFractionDigits: d }))
/** n is a stored value in kg / km; it is converted to the region's unit for display. */
export const fmtKg = (n) => (n === null || n === undefined ? '—' : `${fmtNumber(kgToDisplay(n, getRegion()?.weight_unit), 1)} ${weightUnit(getRegion()?.weight_unit)}`)
export const fmtKm = (n) => (n === null || n === undefined ? '—' : `${fmtNumber(kmToDisplay(n, getRegion()?.distance_unit), 1)} ${distanceUnit(getRegion()?.distance_unit)}`)
export const fmtPct = (n) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(1)}%`)

export function fmtDuration(min) {
  if (min === null || min === undefined) return '—'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h ? `${h} h ${m} min` : `${m} min`
}

export const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

/** value for <input type="datetime-local"> from an ISO string */
export function toLocalInput(v) {
  if (!v) return ''
  const d = new Date(v)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
export const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null)
export const todayISO = () => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
export const addDaysISO = (iso, days) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function daysUntil(dateStr) {
  if (!dateStr) return null
  return Math.ceil((new Date(`${dateStr}T00:00:00`).getTime() - new Date(todayISO() + 'T00:00:00').getTime()) / 86400000)
}

// ---- CSV export (no dependency) -------------------------------------------------------------
export function toCSV(rows, columns) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = columns.map((c) => esc(c.label)).join(',')
  const body = rows.map((r) => columns.map((c) => esc(typeof c.value === 'function' ? c.value(r) : r[c.key])).join(','))
  return [head, ...body].join('\n')
}
export function downloadFile(name, content, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿' + content], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
