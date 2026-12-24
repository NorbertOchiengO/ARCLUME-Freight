// Unit tests for the integration framework's pure modules. Run with:  npm run test:functions   (Node >= 22.6; no network, no Deno, no Supabase)
import test from 'node:test'
import assert from 'node:assert/strict'
import { importKey, encryptJson, decryptJson } from '../../supabase/functions/_shared/integrations/crypto.ts'
import { typedFetch, redact, ProviderError } from '../../supabase/functions/_shared/integrations/http.ts'

const KEY = Buffer.alloc(32, 7).toString('base64')

test('encrypt/decrypt round trip; ciphertext differs each time and hides the value', async () => {
  const key = await importKey(KEY)
  const a = await encryptJson(key, { access_token: 'tok-123' }, 'org-1')
  const b = await encryptJson(key, { access_token: 'tok-123' }, 'org-1')
  assert.notEqual(a.ciphertext, b.ciphertext)
  assert.ok(!Buffer.from(a.ciphertext, 'base64').toString('latin1').includes('tok-123'))
  assert.deepEqual(await decryptJson(key, a.ciphertext, a.iv, 'org-1'), { access_token: 'tok-123' })
})
test('a secret moved to another organisation cannot be decrypted (AAD binding)', async () => {
  const key = await importKey(KEY)
  const a = await encryptJson(key, { x: 1 }, 'org-1')
  await assert.rejects(() => decryptJson(key, a.ciphertext, a.iv, 'org-2'), /could not be decrypted/)
})
test('wrong key and tampered ciphertext fail with the same vague message', async () => {
  const key = await importKey(KEY); const other = await importKey(Buffer.alloc(32, 9).toString('base64'))
  const a = await encryptJson(key, { x: 1 }, 'o')
  await assert.rejects(() => decryptJson(other, a.ciphertext, a.iv, 'o'), /could not be decrypted/)
  const bytes = Buffer.from(a.ciphertext, 'base64'); bytes[0] ^= 1
  await assert.rejects(() => decryptJson(key, bytes.toString('base64'), a.iv, 'o'), /could not be decrypted/)
})
test('missing, malformed and short keys are rejected', async () => {
  await assert.rejects(() => importKey(undefined), /not configured/)
  await assert.rejects(() => importKey(Buffer.alloc(16).toString('base64')), /32 bytes/)
  await assert.rejects(() => importKey('***not base64***'), /base64|32 bytes/)
})

test('redact removes keys, tokens and bearer headers', () => {
  assert.equal(redact('https://x/y?webKey=SECRET&a=1'), 'https://x/y?webKey=[redacted]&a=1')
  assert.equal(redact('GET https://r?apiKey=abc123&origin=1,2'), 'GET https://r?apiKey=[redacted]&origin=1,2')
  assert.ok(!redact('Authorization: Bearer abcdefghijklmnop12345').includes('abcdefghijklmnop12345'))
  assert.ok(!redact('failed for ?access_token=zzz').includes('zzz'))
})

const res = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) })
const noSleep = async () => {}

test('typedFetch retries 503 then succeeds', async () => {
  let n = 0
  const r = await typedFetch('https://p.test/a', { fetchImpl: async () => (++n < 3 ? res(503, 'down') : res(200, { ok: 1 })), sleep: noSleep })
  assert.equal(r.status, 200); assert.equal(r.attempts, 3); assert.deepEqual(r.json, { ok: 1 })
})
test('typedFetch honours Retry-After on 429 (capped) and gives up after the retry budget', async () => {
  const waits = []
  let n = 0
  const r = await typedFetch('https://p.test/a', { retries: 1, maxRetryAfterMs: 2000, fetchImpl: async () => { n++; return res(429, 'slow', { 'retry-after': '120' }) }, sleep: async (ms) => { waits.push(ms) } })
  assert.equal(n, 2); assert.deepEqual(waits, [2000]); assert.equal(r.status, 429)    // returns the last response; the caller decides
})
test('typedFetch does not retry client errors', async () => {
  let n = 0
  const r = await typedFetch('https://p.test/a', { fetchImpl: async () => { n++; return res(401, { message: 'no' }) }, sleep: noSleep })
  assert.equal(n, 1); assert.equal(r.status, 401)
})
test('typedFetch turns network failure into a redacted ProviderError after retries', async () => {
  let n = 0
  await assert.rejects(
    () => typedFetch('https://p.test/a?apiKey=SECRET', { retries: 2, fetchImpl: async () => { n++; throw new Error('connect ECONNREFUSED https://p.test/a?apiKey=SECRET') }, sleep: noSleep }),
    (e) => e instanceof ProviderError && e.retryable && !e.message.includes('SECRET'))
  assert.equal(n, 3)
})
test('typedFetch aborts a hung call at the timeout', async () => {
  await assert.rejects(
    () => typedFetch('https://p.test/a', { timeoutMs: 20, retries: 0, fetchImpl: (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))), sleep: noSleep }),
    /timed out/)
})
