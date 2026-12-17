// Translate database / API errors into messages a dispatcher or driver can act on.
const BY_CODE = {
  '23505': 'That record already exists (a unique value is duplicated).',
  '23503': 'That record is linked to other data and cannot be changed this way.',
  '23514': null, // our own validation messages come through as-is
  '23P01': 'The driver or vehicle is already booked for an overlapping assignment.',
  '42501': null,
  '28000': null,
  '54000': null,
  PGRST116: 'We could not find that record.',
  PGRST301: 'Your session has expired. Please sign in again.',
}

export function friendlyError(error) {
  if (!error) return new Error('Something went wrong.')
  if (error instanceof Error && error.friendly) return error
  const code = error.code || ''
  let message = error.message || String(error)
  if (/row-level security|permission denied/i.test(message)) {
    message = 'You do not have permission to do that.'
  } else if (/duplicate key value/i.test(message) && /registration/.test(message)) {
    message = 'A vehicle with that registration number already exists.'
  } else if (/duplicate key value/i.test(message) && /licence_number/.test(message)) {
    message = 'A driver with that licence number already exists.'
  } else if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    message = 'You appear to be offline or the server is unreachable.'
  } else if (BY_CODE[code]) {
    message = BY_CODE[code]
  }
  const err = new Error(message)
  err.friendly = true
  err.code = code
  err.original = error
  err.isNetwork = /offline|unreachable/i.test(message)
  return err
}

export const isWarningAck = (e) => /^warnings_unacknowledged:/.test(e?.original?.message || e?.message || '')
export const warningText = (e) => (e?.original?.message || e?.message || '').replace(/^warnings_unacknowledged:\s*/, '')
