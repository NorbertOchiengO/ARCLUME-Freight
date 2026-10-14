import { demoShipments } from '../data/demoShipments.js'
import { normaliseReference } from './validation.js'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Simulated lookup against the local demo records.
 * Resolves with the matching record, or null when the reference is unknown.
 * There is no live carrier integration — the delay only exercises the UI.
 */
export async function lookupShipment(input) {
  await wait(650)
  const ref = normaliseReference(input)
  return demoShipments.find((s) => s.reference === ref) ?? null
}
