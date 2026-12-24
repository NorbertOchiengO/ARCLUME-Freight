// Typed fetch for provider calls: hard timeout, bounded retries with exponential backoff + jitter, rate-limit (429 / Retry-After) handling,
// and redaction so a URL or message that reaches a log or a stored error never contains a key or token.

export type FetchOptions = {
  method?: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
  retries?: number            // extra attempts after the first (default 2)
  baseDelayMs?: number        // default 400
  maxRetryAfterMs?: number    // never wait longer than this for a Retry-After header (default 5000)
  fetchImpl?: typeof fetch    // injected in tests: nothing in the test suite touches the network
  sleep?: (ms: number) => Promise<void>
}
export type HttpResult = { status: number; ok: boolean; json: unknown; text: string; attempts: number }

export class ProviderError extends Error {
  status: number
  retryable: boolean
  constructor(message: string, status = 0, retryable = false) { super(message); this.status = status; this.retryable = retryable }
}

const SECRET_PARAMS = /([?&](?:webkey|apikey|api_key|key|access_token|refresh_token|client_secret|token|code|assertion)=)[^&#\s]*/gi

/** Removes credential-bearing query parameters and bearer/basic tokens from any string destined for a log, an error or a database row. */
export function redact(s: unknown): string {
  return String(s ?? '').replace(SECRET_PARAMS, '$1[redacted]').replace(/(authorization["']?\s*[:=]\s*["']?)(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1$2 [redacted]').replace(/(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [redacted]')
}

/** One structured log line. Callers pass counts and ids, never payloads. */
export function safeLog(event: string, fields: Record<string, unknown> = {}): void {
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) clean[k] = typeof v === 'string' ? redact(v) : v
  console.log(JSON.stringify({ event, ...clean }))
}

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])

export async function typedFetch(url: string, opts: FetchOptions = {}): Promise<HttpResult> {
  const { method = 'GET', headers, body, timeoutMs = 10_000, retries = 2, baseDelayMs = 400, maxRetryAfterMs = 5_000 } = opts
  const doFetch = opts.fetchImpl ?? fetch
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let lastErr: ProviderError | null = null
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      const res = await doFetch(url, { method, headers, body, signal: ctl.signal })
      const text = await res.text()
      if (RETRY_STATUS.has(res.status) && attempt <= retries) {
        const ra = Number(res.headers.get('retry-after'))
        const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, maxRetryAfterMs) : Math.min(baseDelayMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 100), maxRetryAfterMs)
        lastErr = new ProviderError(`Provider answered ${res.status}`, res.status, true)
        await sleep(wait)
        continue
      }
      let json: unknown = null
      try { json = text ? JSON.parse(text) : null } catch { /* non-JSON body: callers read .text */ }
      return { status: res.status, ok: res.ok, json, text, attempts: attempt }
    } catch (e) {
      const aborted = (e as Error)?.name === 'AbortError'
      lastErr = new ProviderError(aborted ? `Provider timed out after ${timeoutMs} ms` : `Could not reach the provider: ${redact((e as Error)?.message)}`, 0, true)
      if (attempt > retries) break
      await sleep(Math.min(baseDelayMs * 2 ** (attempt - 1), maxRetryAfterMs))
    } finally { clearTimeout(timer) }
  }
  throw lastErr ?? new ProviderError('Provider call failed', 0, true)
}
