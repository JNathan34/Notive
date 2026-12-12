import type { Provider } from './index.ts'
import type { Cloud, RemoteFile } from '../types/index.ts'
import { RequestError, retryAfter } from './http.ts'
import { fileLimit } from './upload.ts'
import { sha } from '../core/bytes.ts'
export type Send = (url: string, init: RequestInit) => Promise<Response>
export interface RemoteRoot {
  id: string
  name: string
}
export interface CloudAccount {
  kind: Cloud
  roots(): Promise<RemoteRoot[]>
  create(name: string): Promise<RemoteRoot>
  open(id: string): Promise<Provider>
}
export function checkRevision(actual: RemoteFile, expected: RemoteFile) {
  if (actual.rev !== expected.rev || actual.id !== expected.id || actual.path !== expected.path)
    throw new RequestError(412, 'The remote file changed. Refresh before writing.')
}

// Parse only a bounded prefix. Provider error messages can contain file names,
// account details and temporary links. Never forward one to the client.
async function errorDetail(res: Response) {
  const reader = res.body?.getReader()
  if (!reader) return ''
  const buffer = new Uint8Array(8192)
  let length = 0
  try {
    while (length < buffer.length) {
      const { value, done } = await reader.read()
      if (done) break
      const chunk = value.subarray(0, buffer.length - length)
      buffer.set(chunk, length)
      length += chunk.length
    }
    if (length === buffer.length) await reader.cancel()
  } catch {
    // The status and retry header are still useful after an interrupted error.
  } finally {
    reader.releaseLock()
  }
  return new TextDecoder().decode(buffer.subarray(0, length))
}

// Free-form provider messages may include user-chosen file names. Only
// machine-readable codes should change retry, quota and permission decisions.
function hints(detail: string) {
  const codes: string[] = []
  let delay = 0
  try {
    JSON.parse(detail, (key, value: unknown) => {
      if (
        ['code', 'reason', '.tag', 'status', 'error_summary'].includes(key) &&
        typeof value === 'string'
      )
        codes.push(value)
      if (
        key === 'retry_after' &&
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value < 1e9
      )
        delay = Math.max(delay, value * 1000)
      return value
    })
  } catch {
    if (/^[\w./-]{1,256}$/.test(detail)) codes.push(detail)
  }
  return { codes: codes.join('/'), delay }
}
function status(code: number, detail: string) {
  if (code < 400 || code > 599) return 502
  if (code === 401 || code === 429 || code === 410 || code === 507) return code
  if (/insufficient_space|storageQuotaExceeded|quotaLimitReached/i.test(detail)) return 507
  if (
    /rateLimitExceeded|too_many_write_operations|tooManyRequests|upload_traffic_limit_reached|dailyLimitExceeded/i.test(
      detail,
    )
  )
    return 429
  if (/(?:^|\/)reset(?:\/|$)|resyncRequired|resyncChanges/i.test(detail)) return 410
  if (code === 409 && /no_write_permission|access_restricted|restricted_content/.test(detail))
    return 403
  if (code === 409 && /(?:^|\/)not_found(?:\/|$)/.test(detail)) return 404
  return code
}

export async function checked(res: Response, override?: string) {
  if (res.ok) return res
  const { codes, delay } = hints(await errorDetail(res))
  const state = status(res.status, codes)
  const errors: Record<number, string> = {
    401: 'Sign in again to renew access.',
    403: 'Account or application permissions block this action.',
    404: 'The storage location is unavailable. Check access and reconnect.',
    409: 'Storage conflict. Check the file or folder and try again.',
    410: 'The change cursor expired. A full scan is required.',
    412: 'The file changed before the write.',
    429: 'Storage provider is busy. Retry scheduled.',
    507: 'Your provider reports insufficient storage.',
  }
  throw new RequestError(
    state,
    override ?? errors[state] ?? 'The storage provider could not complete this request.',
    Math.max(retryAfter(res.headers.get('retry-after')), state === 429 ? delay : 0),
  )
}
export function authorisedFetch(
  kind: Cloud,
  token: (renew: boolean) => Promise<string>,
  transport: typeof fetch = globalThis.fetch,
): Send {
  const hosts: Record<Cloud, string[]> = {
    google: ['www.googleapis.com'],
    dropbox: ['api.dropboxapi.com', 'content.dropboxapi.com'],
    onedrive: ['graph.microsoft.com'],
  }
  return async (url, init) => {
    const target = new URL(url)
    if (
      target.protocol !== 'https:' ||
      !hosts[kind].includes(target.hostname) ||
      target.port ||
      target.username ||
      target.password ||
      target.hash
    )
      throw Error('Rejected an unexpected provider endpoint.')
    const execute = async (renew: boolean) => {
      const headers = new Headers(init.headers)
      headers.delete('Cookie')
      headers.set('Authorization', 'Bearer ' + (await token(renew)))
      return transport(target, {
        ...init,
        headers,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'manual',
        referrerPolicy: 'no-referrer',
        signal: init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(100000)])
          : AbortSignal.timeout(100000),
      })
    }
    const res = await execute(false)
    if (res.status !== 401) return res
    await res.body?.cancel().catch(() => {})
    init.signal?.throwIfAborted()
    return execute(true)
  }
}
export function cloudId(s: string) {
  if (typeof s !== 'string' || s === '.' || s === '..' || !/^[a-z0-9_!:.~-]{1,256}$/i.test(s))
    throw new RequestError(400, 'Invalid provider identifier.')
  return encodeURIComponent(s)
}

export function validCursor(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= 8192 && value.trim() !== '' && !/\p{Cc}/u.test(value)
  )
}

export function checkSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0)
    throw new RequestError(502, 'The provider returned an invalid file size.')
  if (size > fileLimit) throw new RequestError(413, 'Files can be up to 96 MiB.')
}

// Quotas are advisory. Missing or unrepresentable values stay unknown instead
// of reporting either an empty account or enough space for a pending upload.
export function quotaBytes(value: unknown) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
}
export function remaining(total?: number, used?: number) {
  return total !== undefined && used !== undefined ? Math.max(0, total - used) : undefined
}

// Enforce the limit during transfer, even when an upstream server omitted
// Content-Length or a device sent a stale size. Do not buffer excess bytes.
export async function readFile(res: Response, size: number, hash?: string) {
  await checked(res)
  const reader = res.body?.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let received = 0
  try {
    checkSize(size)
    if (res.status !== 200) throw new RequestError(502, 'Incomplete provider download.')
    if (reader) {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        received += value.byteLength
        if (received > size) throw new RequestError(502, 'Unexpected provider download size.')
        chunks.push(new Uint8Array(value))
      }
    }
  } catch (e) {
    await reader?.cancel().catch(() => {})
    throw e
  } finally {
    reader?.releaseLock()
  }
  if (received !== size) throw new RequestError(502, 'The provider download was interrupted.')
  const data = new Blob(chunks)
  if (hash && (await sha(data)) !== hash) throw new RequestError(502, 'Provider checksum mismatch.')
  return data
}
