import { bytes, decode } from '../core/bytes.ts'
const toBase64 = (a: Uint8Array) => btoa(Array.from(a, (b) => String.fromCharCode(b)).join(''))
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export function secret() {
  return toBase64(crypto.getRandomValues(new Uint8Array(32)))
}
export async function credentialKey(encoded: string) {
  const data = fromBase64(encoded)
  if (data.length !== 32) throw Error('Encryption key must contain 32 random bytes.')
  return crypto.subtle.importKey('raw', data, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
export async function seal(key: CryptoKey, context: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: bytes(context) },
    key,
    bytes(value),
  )
  return '1.' + toBase64(iv) + '.' + toBase64(new Uint8Array(encrypted))
}
export async function unseal(key: CryptoKey, context: string, payload: string) {
  const [version, iv, body, ...rest] = payload.split('.')
  if (version !== '1' || !iv || !body || rest.length) throw Error('Unsupported credential envelope.')
  return decode(
    new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(iv), additionalData: bytes(context) },
        key,
        fromBase64(body),
      ),
    ),
  )
}
