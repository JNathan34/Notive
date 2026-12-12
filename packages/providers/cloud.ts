import type { Provider } from './index.ts'
import type { Cloud, RemoteFile } from '../types/index.ts'
import { RequestError, retryAfter } from './http.ts'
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
export async function checked(res: Response, override?: string) {
  if (res.ok) return res
  const text = (await res.text()).slice(0, 3000)
  const code = res.status
  const state =
    code === 429 || /rateLimitExceeded|userRateLimitExceeded|too_many_write_operations/.test(text)
      ? 429
      : code === 507 || /insufficient_space|storageQuotaExceeded|quotaLimitReached/.test(text)
        ? 507
        : code === 410 || /reset\/|resyncRequired|resyncChangesApplyDifferences/.test(text)
          ? 410
          : code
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
    retryAfter(res.headers.get('retry-after')),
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
      target.password
    )
      throw Error('Rejected an unexpected provider endpoint.')
    const execute = async (renew: boolean) => {
      const headers = new Headers(init.headers)
      headers.set('Authorization', 'Bearer ' + (await token(renew)))
      return transport(target, {
        ...init,
        headers,
        cache: 'no-store',
        redirect: 'manual',
        signal: init.signal ?? AbortSignal.timeout(100000),
      })
    }
    const res = await execute(false)
    return res.status === 401 ? execute(true) : res
  }
}
export function cloudId(s: string) {
  if (!/^[a-z0-9_!:.~-]{1,256}$/i.test(s)) throw Error('Invalid provider identifier.')
  return encodeURIComponent(s)
}
