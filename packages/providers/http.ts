import { getSession, nativeShell, secureOrigin, storeSession } from './shell.ts'
import { safeOrigin } from '../security/paths.ts'
import { sha } from '../core/bytes.ts'
import type { Cloud } from '../types/index.ts'

export class RequestError extends Error {
  status: number
  retryMs: number
  constructor(status: number, message: string, retryMs = 0) {
    super(message)
    this.status = status
    this.retryMs = retryMs
  }
}
export function retryAfter(value: string | null) {
  if (!value) return 0
  return Math.max(
    0,
    Number.isFinite(Number(value)) ? Number(value) * 1000 : Date.parse(value) - Date.now() || 0,
  )
}
export type Transport = (url: string, init: RequestInit) => Promise<Response>
// Account assertions protect against switching a shared browser session while a request is queued.
// They are not authentication credentials and never replace the server-side ownership check.
export function accountTransport(
  provider: Cloud,
  account: string,
  transport: Transport = globalThis.fetch,
  link?: string,
): Transport {
  const digest = sha(provider + ':' + account)
  return async (url, init) => {
    const headers = new Headers(init.headers)
    headers.set('X-Folio-Account', await digest)
    if (link) headers.set('X-Folio-Link', link)
    return transport(url, { ...init, headers })
  }
}
export async function api(
  origin: string,
  route: string,
  init: RequestInit = {},
  transport: Transport = globalThis.fetch,
) {
  if (!route.startsWith('/') || route.split('?')[0].split('/').includes('..') || route.includes('\\'))
    throw Error('Invalid API route.')
  const headers = new Headers(init.headers)
  headers.set('X-Folio-Client', '1')
  if (typeof init.body === 'string' && !headers.has('content-type'))
    headers.set('content-type', 'application/json')
  const base = safeOrigin(origin)
  const native = nativeShell()
  if (native) {
    secureOrigin(base)
    headers.delete('authorization')
    if (!route.startsWith('/auth/device/')) {
      const token = await getSession(base)
      if (token) headers.set('Authorization', 'Bearer ' + token)
    }
  }
  const res = await transport(base + '/api/v1' + route, {
    ...init,
    headers,
    credentials: native ? 'omit' : 'include',
    cache: 'no-store',
    redirect: 'error',
    signal: init.signal ?? AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    throw new RequestError(
      res.status,
      body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
        ? body.message.slice(0, 320)
        : 'Server request failed (' + res.status + ').',
      retryAfter(res.headers.get('retry-after')),
    )
  }
  if (native && (route === '/auth/logout' || route === '/auth/revoke-all'))
    await storeSession(base, null)
  return res
}
export async function json<T>(
  origin: string,
  route: string,
  body?: unknown,
  transport?: Transport,
): Promise<T> {
  const r = await api(
    origin,
    route,
    body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) },
    transport,
  )
  if (!r.headers.get('Content-Type')?.includes('application/json'))
    throw Error('No compatible server at this address. Open the server edition to connect storage.')
  const data: unknown = await r.json()
  if (
    nativeShell() &&
    /^\/cloud\/(google|dropbox|onedrive)\/disconnect$/.test(route) &&
    data &&
    typeof data === 'object' &&
    'signedOut' in data &&
    data.signedOut === true
  )
    await storeSession(safeOrigin(origin), null)
  return data as T
}
