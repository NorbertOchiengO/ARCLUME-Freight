// Unit conversion. The database stores METRIC values only (km, kg); regions decide what people see and type.
// Pure functions — covered by tests/units.test.js.
export const KM_PER_MILE = 1.609344
export const KG_PER_LB = 0.45359237

export const roundTo = (n, dp = 1) => {
  const f = 10 ** dp
  return Math.round((Number(n) + Number.EPSILON) * f) / f
}
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v))

export const distanceUnit = (u) => (u === 'mi' ? 'mi' : 'km')
export const weightUnit = (u) => (u === 'lb' ? 'lb' : 'kg')

/** stored km -> number in the display unit (rounded), or null */
export function kmToDisplay(km, unit = 'km', dp = 1) {
  const v = num(km)
  if (v === null) return null
  return roundTo(distanceUnit(unit) === 'mi' ? v / KM_PER_MILE : v, dp)
}
/** a number typed in the display unit -> km to store (2 dp, the column precision), or null */
export function displayToKm(value, unit = 'km') {
  const v = num(value)
  if (v === null) return null
  return roundTo(distanceUnit(unit) === 'mi' ? v * KM_PER_MILE : v, 2)
}
export function kgToDisplay(kg, unit = 'kg', dp = 1) {
  const v = num(kg)
  if (v === null) return null
  return roundTo(weightUnit(unit) === 'lb' ? v / KG_PER_LB : v, dp)
}
export function displayToKg(value, unit = 'kg') {
  const v = num(value)
  if (v === null) return null
  return roundTo(weightUnit(unit) === 'lb' ? v * KG_PER_LB : v, 2)
}
// Speeds / per-distance rates use the same factor.
export const kmhToDisplay = (kmh, unit = 'km', dp = 0) => kmToDisplay(kmh, unit, dp)
