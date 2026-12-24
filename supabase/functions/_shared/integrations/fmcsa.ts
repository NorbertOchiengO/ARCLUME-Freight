// FMCSA QCMobile adapter (read-only). Written against https://mobile.fmcsa.dot.gov/QCDevsite/docs/qcApi (endpoints, `webKey` query parameter,
// status codes 400/401/404/500) and https://mobile.fmcsa.dot.gov/QCDevsite/docs/apiElements (carrier elements).
//
// WHAT IS NOT VERIFIED (deliberately not guessed): the JSON ENVELOPE around the carrier object, and the fields of the /authority and
// /docket-numbers responses — the pages above do not document them. So:
//   * extractCarrier() accepts the shapes that are plausible ({content:{carrier}}, {content:[{carrier}]}, {carrier}) and returns null for anything else,
//     which surfaces as "response format not recognised" instead of a wrong answer;
//   * the authority response is stored and shown RAW, never interpreted.
// Replace the fixtures in tests/functions with one real (public) response as soon as a webKey exists.
import { typedFetch, ProviderError } from './http.ts'

export const FMCSA_BASE = 'https://mobile.fmcsa.dot.gov/qc/services'

export type Carrier = {
  dot_number: string | null; mc_number: string | null; legal_name: string | null; dba_name: string | null
  allowed_to_operate: 'Y' | 'N' | null; out_of_service: 'Y' | 'N' | null; out_of_service_date: string | null; complaint_count: number | null
  phy_street: string | null; phy_city: string | null; phy_state: string | null; phy_zip: string | null; phy_country: string | null; telephone: string | null
}
export type Lookup = { kind: 'mc' | 'usdot'; value: string }

/** Accepts "MC-123456", "mc 123456", "123456". Digits only, 1-10 of them. Returns null when it is not a plausible number. */
export function normaliseNumber(input: unknown): string | null {
  const digits = String(input ?? '').trim().replace(/^(mc|usdot|dot)[\s#:-]*/i, '').replace(/[\s,-]/g, '')
  return /^[0-9]{1,10}$/.test(digits) ? digits.replace(/^0+(?=\d)/, '') : null
}

const str = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim())
const yn = (v: unknown): 'Y' | 'N' | null => (v === 'Y' || v === 'N' ? v : null)

// deno-lint-ignore no-explicit-any
export function extractCarrier(json: any): Record<string, unknown> | null {
  const c = json?.content
  const first = Array.isArray(c) ? c[0] : c
  const carrier = first?.carrier ?? json?.carrier ?? (first && typeof first === 'object' && ('legalName' in first || 'dotNumber' in first) ? first : null)
  return carrier && typeof carrier === 'object' ? carrier : null
}

/** Maps ONLY elements named on the "API Elements" page. `allowToOperate` is the documented spelling; `allowedToOperate` is also accepted. */
export function mapCarrier(raw: Record<string, unknown>): Carrier {
  const n = Number(raw.complaintCount)
  return {
    dot_number: str(raw.dotNumber), mc_number: str(raw.mcNumber), legal_name: str(raw.legalName), dba_name: str(raw.dbaName),
    allowed_to_operate: yn(raw.allowToOperate ?? raw.allowedToOperate), out_of_service: yn(raw.outOfService), out_of_service_date: str(raw.outOfServiceDate),
    complaint_count: Number.isFinite(n) ? n : null,
    phy_street: str(raw.phyStreet), phy_city: str(raw.phyCity), phy_state: str(raw.phyState), phy_zip: str(raw.phyZip), phy_country: str(raw.phyCountry), telephone: str(raw.telephone),
  }
}

export type LookupResult =
  | { outcome: 'not_found' }
  | { outcome: 'found'; carrier: Carrier; authorityRaw: unknown | null; authorityError: string | null }

const MAX_RAW = 20_000

export async function lookupFmcsa(webKey: string, q: Lookup, opts: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Promise<LookupResult> {
  if (!webKey) throw new ProviderError('FMCSA_WEBKEY is not configured on the server', 0, false)
  const key = encodeURIComponent(webKey)
  const path = q.kind === 'mc' ? `/carriers/docket-number/${q.value}/` : `/carriers/${q.value}`
  const call = (p: string) => typedFetch(`${FMCSA_BASE}${p}${p.includes('?') ? '&' : '?'}webKey=${key}`, { timeoutMs: 10_000, retries: 2, fetchImpl: opts.fetchImpl, sleep: opts.sleep, headers: { Accept: 'application/json' } })
  const r = await call(path)
  if (r.status === 404) return { outcome: 'not_found' }
  if (r.status === 401) throw new ProviderError('FMCSA rejected the webKey (401). The platform administrator must check FMCSA_WEBKEY.', 401, false)
  if (r.status === 400) throw new ProviderError('FMCSA rejected the request (400): check the number.', 400, false)
  if (!r.ok) throw new ProviderError(`FMCSA answered ${r.status}`, r.status, r.status >= 500)
  const raw = extractCarrier(r.json)
  if (!raw) {
    // An empty result and an unrecognised shape look alike from here; an empty JSON body or empty content means "not found".
    const content = r.json && typeof r.json === 'object' ? (r.json as { content?: unknown }).content : undefined
    const hasContentKey = !!r.json && typeof r.json === 'object' && 'content' in (r.json as object)
    const empty = r.json === null || (hasContentKey && (content === null || (Array.isArray(content) && content.length === 0)))
    if (empty) return { outcome: 'not_found' }
    throw new ProviderError('FMCSA response format not recognised (the response envelope is not documented). Nothing was saved.', 502, false)
  }
  const carrier = mapCarrier(raw)
  let authorityRaw: unknown | null = null; let authorityError: string | null = null
  const dot = normaliseNumber(carrier.dot_number)
  if (dot) {
    try {
      const a = await call(`/carriers/${dot}/authority`)
      if (a.ok && a.json !== null) { authorityRaw = JSON.stringify(a.json).length > MAX_RAW ? { truncated: true } : a.json } else authorityError = `FMCSA authority endpoint answered ${a.status}`
    } catch (e) { authorityError = (e as Error).message }
  }
  return { outcome: 'found', carrier, authorityRaw, authorityError }
}
