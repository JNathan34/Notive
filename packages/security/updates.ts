// The service distributes public release records. It never receives an account,
// version query, device identifier, vault name, token or list of installed files.
import { z } from 'zod'
import { brand } from '../ui/brand.ts'
import { sha } from '../core/bytes.ts'

export const targets = ['windows-x64', 'windows-arm64', 'android-review', 'android-play'] as const
export type UpdateTarget = (typeof targets)[number]
const format = 'Notive update 1'
const version = z.string().regex(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/)
const build = z.number().int().positive().max(2100000000)
const maxBytes = 25 * 1024 * 1024
const target = z.enum(targets)
export const environment = z.strictObject({ target, version, build })
export type Installed = z.infer<typeof environment>
export const releaseInfo = environment
  .extend({
    delivery: z.enum(['private', 'direct', 'play']),
    size: z.number().int().min(0).max(maxBytes),
    sha256: z.string().regex(/^[\da-f]{64}$/),
    notes: z
      .string()
      .min(1)
      .max(360)
      .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u),
  })
  .refine((r) =>
    r.target === 'android-play'
      ? r.delivery === 'play' && r.size === 0 && r.sha256 === '0'.repeat(64)
      : r.delivery !== 'play' && r.size > 0,
  )
export type Release = z.infer<typeof releaseInfo>
const signed = z.strictObject({ release: releaseInfo, signature: z.string().regex(/^[\da-f]{768}$/) })
export type SignedUpdate = z.infer<typeof signed>
const none = z.strictObject({ status: z.literal('unpublished'), target })
export const updateRoot = brand.hostedOrigin + '/updates/v1/'
export const updateFile = (r: Installed) =>
  r.target === 'android-review'
    ? `Notive-${r.version}-review.apk`
    : r.target === 'android-play'
      ? undefined
      : `Notive_${r.version}_${r.target.slice(8)}-setup.exe`
export function releasePath(r: Release) {
  if (r.delivery !== 'direct' || !updateFile(r)) throw Error('This update is not a public download.')
  return updateRoot + r.build + '/' + updateFile(r)
}
// A fixed UTF-8 sequence, independent of JSON ordering and platform newlines.
// Shipping only single-line notes makes the field boundaries unambiguous.
export function signedText(record: Release) {
  const r = releaseInfo.parse(record)
  return [format, r.target, r.version, r.build, r.delivery, r.size, r.sha256, r.notes].join('\n')
}
export const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16))
const invalid = () =>
  Error('This update could not be verified. Keep your current version and try again later.')
export function compareVersions(a: string, b: string) {
  const left = version.parse(a).split('.').map(Number)
  const right = version.parse(b).split('.').map(Number)
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}
export function isUpgrade(r: Installed, current: Installed) {
  return (
    r.target === current.target &&
    r.build > current.build &&
    compareVersions(r.version, current.version) >= 0
  )
}
export async function verifyRelease(
  value: unknown,
  expected: UpdateTarget,
  modulus: string,
): Promise<SignedUpdate> {
  const data = signed.safeParse(value)
  if (!data.success || data.data.release.target !== expected || !/^[a-f\d]{768}$/.test(modulus))
    throw invalid()
  const n = btoa(String.fromCharCode(...bytes(modulus)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', e: 'AQAB', n, alg: 'RS256', ext: true },
    alg,
    false,
    ['verify'],
  )
  const message = new TextEncoder().encode(signedText(data.data.release))
  if (!(await crypto.subtle.verify(alg, key, bytes(data.data.signature), message))) throw invalid()
  return data.data
}
type Load = typeof fetch
async function read(
  url: string,
  size: number,
  signal: AbortSignal,
  send: Load,
  progress?: (bytes: number) => void,
) {
  const r = await send(url, {
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  if (r.status !== 200 || !r.body || r.redirected || (r.url && r.url !== url))
    throw Error('No response from the update service. Check your connection and try again.')
  const reader = r.body.getReader()
  const result = new Uint8Array(size)
  let used = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const part = await reader.read()
      if (part.done) break
      if (part.value.byteLength > size - used) throw invalid()
      result.set(part.value, used)
      used += part.value.byteLength
      progress?.(used)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return result.subarray(0, used)
}
export async function offlineUpdate(file: File, current: Installed, modulus: string) {
  if (file.size > 16384 || !/\.json$/i.test(file.name))
    throw Error('Choose the small JSON update record supplied with your installer.')
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  } catch {
    throw invalid()
  }
  const item = await verifyRelease(parsed, current.target, modulus)
  if (item.release.delivery !== 'private') throw invalid()
  if (!isUpgrade(item.release, current))
    throw Error('This package is not newer than your installation.')
  return item
}
export async function latest(
  current: Installed,
  modulus: string,
  signal: AbortSignal,
  send: Load = fetch,
) {
  const info = environment.parse(current)
  const data = await read(updateRoot + info.target + '.json', 16384, signal, send)
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))
  } catch {
    throw invalid()
  }
  const empty = none.safeParse(parsed)
  if (empty.success && empty.data.target === info.target) return { status: 'unpublished' as const }
  const item = await verifyRelease(parsed, info.target, modulus)
  if (!isUpgrade(item.release, info)) {
    if (
      item.release.build > info.build ||
      compareVersions(item.release.version, info.version) > 0 ||
      (item.release.build === info.build && item.release.version !== info.version)
    )
      throw invalid()
    return { status: 'current' as const }
  }
  return { status: 'available' as const, item }
}
export async function checkBytes(r: Release, data: Uint8Array) {
  if (!r.size || data.byteLength !== r.size || r.delivery === 'play' || (await sha(data)) !== r.sha256)
    throw invalid()
}
export async function downloadUpdate(
  item: SignedUpdate,
  current: Installed,
  modulus: string,
  signal: AbortSignal,
  progress: (count: number) => void,
  file?: File,
  send: Load = fetch,
) {
  const { release: r } = await verifyRelease(item, current.target, modulus)
  if (!isUpgrade(r, current) || r.delivery === 'play') throw invalid()
  let data
  if (r.delivery === 'private') {
    if (!file || file.name !== updateFile(r) || file.size !== r.size)
      throw Error('Choose the matching installer from the private release package.')
    data = new Uint8Array(await file.arrayBuffer())
  } else {
    if (file) throw invalid()
    data = await read(releasePath(r), r.size, signal, send, progress)
  }
  signal.throwIfAborted()
  await checkBytes(r, data)
  signal.throwIfAborted()
  return data
}
