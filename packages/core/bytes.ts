export const id = () => crypto.randomUUID() as string
export const bytes = (s: string) => new TextEncoder().encode(s)
export const decode = (b: Uint8Array) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b)
export async function sha(data: Uint8Array | Blob | string) {
  const input =
    typeof data === 'string'
      ? bytes(data)
      : data instanceof Blob
        ? new Uint8Array(await data.arrayBuffer())
        : new Uint8Array(data)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}
export const lines = (s: string) => s.replace(/\r\n?/g, '\n')
export const ending = (s: string) => s.match(/\r\n|\r|\n/)?.[0] ?? '\n'
export function isStorageFull(error: unknown) {
  // IndexedDB can fail at commit, after the individual writes succeeded.
  // Dexie then wraps the original DOMException in an AbortError.
  if (!error || typeof error !== 'object' || !('name' in error)) return false
  if (error.name === 'QuotaExceededError') return true
  if (error.name !== 'AbortError' || !('inner' in error)) return false
  const reason = error.inner
  return (
    typeof reason === 'object' &&
    reason !== null &&
    'name' in reason &&
    reason.name === 'QuotaExceededError'
  )
}
export function errorText(e: unknown) {
  if (isStorageFull(e)) return 'Device storage is full. Free some space and try again.'
  return e instanceof Error ? e.message : String(e)
}
export function kindOf(path: string) {
  return /\.md$/i.test(path)
    ? ('note' as const)
    : /\.canvas$/i.test(path)
      ? ('canvas' as const)
      : ('asset' as const)
}
export function mediaType(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  const types: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    pdf: 'application/pdf',
    txt: 'text/plain',
    csv: 'text/plain',
    md: 'text/markdown',
  }
  return Object.hasOwn(types, ext) ? types[ext] : 'application/octet-stream'
}
