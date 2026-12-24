// Encryption for provider credentials held in `integration_secrets`. AES-256-GCM with a fresh random 96-bit IV per write.
// The key is the Edge Function secret INTEGRATION_ENC_KEY (base64 of 32 random bytes: `openssl rand -base64 32`). It is never stored in the database,
// so a database dump alone does not reveal any token. Pure Web Crypto: runs in Deno and Node, which lets the unit tests run without Deno.

const b64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string): Uint8Array<ArrayBuffer> => { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out }

export async function importKey(keyB64: string | undefined): Promise<CryptoKey> {
  if (!keyB64) throw new Error('INTEGRATION_ENC_KEY is not configured on the server')
  let raw: Uint8Array<ArrayBuffer>
  try { raw = unb64(keyB64.trim()) } catch { throw new Error('INTEGRATION_ENC_KEY is not valid base64') }
  if (raw.length !== 32) throw new Error('INTEGRATION_ENC_KEY must decode to exactly 32 bytes')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

/** Encrypts a JSON-serialisable object. `aad` (e.g. the organisation id) binds the ciphertext to its owner: moving a row to another org makes it undecryptable. */
export async function encryptJson(key: CryptoKey, value: unknown, aad: string): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = new TextEncoder().encode(JSON.stringify(value))
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, data)
  return { ciphertext: b64(new Uint8Array(enc)), iv: b64(iv) }
}

export async function decryptJson<T = Record<string, unknown>>(key: CryptoKey, ciphertext: string, iv: string, aad: string): Promise<T> {
  try {
    const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(aad) }, key, unb64(ciphertext))
    return JSON.parse(new TextDecoder().decode(dec)) as T
  } catch {
    // Deliberately vague: never reveal whether the key, the IV or the binding was wrong.
    throw new Error('Stored credentials could not be decrypted')
  }
}
