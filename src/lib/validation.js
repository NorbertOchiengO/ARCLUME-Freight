import { z } from 'zod'
import { serviceOptions } from '../data/services.js'

const digitCount = (value) => value.replace(/\D/g, '').length

// Local YYYY-MM-DD for "today" (avoids UTC off-by-one from toISOString()).
function todayLocalISO() {
  const d = new Date()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${month}-${day}`
}

export const quoteSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(100, 'Keep your name under 100 characters.'),
  business: z.string().trim().max(120, 'Keep the business name under 120 characters.'),
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address.')
    .email('Enter a valid email address, for example name@company.com.'),
  phone: z
    .string()
    .trim()
    .min(1, 'Enter a phone number.')
    .regex(/^\+?[\d\s().-]+$/, 'Use digits only, with an optional + and spaces, dashes or brackets.')
    .refine((v) => digitCount(v) >= 7 && digitCount(v) <= 15, 'Enter a phone number with 7 to 15 digits.'),
  origin: z.string().trim().min(2, 'Enter the origin location.').max(120, 'Keep the origin under 120 characters.'),
  destination: z
    .string()
    .trim()
    .min(2, 'Enter the destination location.')
    .max(120, 'Keep the destination under 120 characters.'),
  service: z
    .string()
    .min(1, 'Choose a shipment or service type.')
    .refine((v) => serviceOptions.includes(v), 'Choose a shipment or service type from the list.'),
  date: z.string().refine((v) => v === '' || v >= todayLocalISO(), 'Choose today or a future date.'),
  cargo: z
    .string()
    .trim()
    .min(5, 'Briefly describe what is being moved (at least 5 characters).')
    .max(600, 'Keep the cargo description under 600 characters.'),
  requirements: z.string().trim().max(1000, 'Keep additional requirements under 1000 characters.'),
})

export const quoteDefaultValues = {
  name: '',
  business: '',
  email: '',
  phone: '',
  origin: '',
  destination: '',
  service: '',
  date: '',
  cargo: '',
  requirements: '',
}

// Tracking references: live shipments look like ARF-SHP-2026-0001; the legacy demo records look like ARF-2048.
export const LIVE_REFERENCE_PATTERN = /^ARF-SHP-\d{4}-\d{4,}$/
export const DEMO_REFERENCE_PATTERN = /^ARF-\d{4}$/
export const TRACKING_REFERENCE_PATTERN = /^(ARF-SHP-\d{4}-\d{4,}|ARF-\d{4})$/

export function normaliseReference(input) {
  return input.trim().toUpperCase().replace(/\s+/g, '')
}

/** Returns an error message, or '' when the reference is well-formed. */
export function validateTrackingReference(input) {
  const ref = normaliseReference(input)
  if (!ref) return 'Enter a tracking reference to continue.'
  if (!TRACKING_REFERENCE_PATTERN.test(ref)) return 'References look like ARF-SHP-2026-0001 (from your booking confirmation).'
  return ''
}
