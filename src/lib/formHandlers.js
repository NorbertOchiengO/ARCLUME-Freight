// Form processing lives here, separate from the presentation components.
//
// With Supabase configured the quote request is stored through the `submit_quote_request` RPC (validated, rate limited and
// honeypot-checked in the database). Without a backend it falls back to a clearly-labelled local demo.
import { isSupabaseConfigured } from '../services/supabase/client.js'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const quotesAreLive = isSupabaseConfigured

export async function submitQuoteRequest(values, honeypot = '') {
  if (isSupabaseConfigured) {
    const { publicQuote } = await import('../services/tracking/trackingService.js')
    const res = await publicQuote(values, honeypot)
    return { ok: true, demo: false, reference: res.reference }
  }
  await wait(900)
  const reference = `DEMO-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  return { ok: true, demo: true, reference, submitted: values }
}
