import { sha } from '../core/bytes.ts'
import { api, RequestError, type Transport } from './http.ts'
import type { RemoteFile } from '../types/index.ts'
import type { TransferControl } from './index.ts'

// HTTP storage protocol v1. An unconfirmed commit is reconciled by the sync
// engine on a new listing. Upload identifiers alone confer no authority.
export const chunkBytes = 2 * 1024 * 1024
export const threshold = 4 * 1024 * 1024
export const fileLimit = 96 * 1024 * 1024
export interface Upload {
  path: string
  operation: string
  id?: string
  rev?: string
  hash: string
  size: number
}
type Session = { token: string; received: number[] }
function received(session: Session, parts: number) {
  if (
    !/^[a-f0-9-]{36}$/.test(session.token) ||
    !Array.isArray(session.received) ||
    session.received.some((n) => !Number.isInteger(n) || n < 0 || n >= parts)
  )
    throw Error('Invalid transfer state. Restart sync.')
  return new Set(session.received)
}
export function partSize(size: number, i: number) {
  return Math.min(chunkBytes, size - i * chunkBytes)
}
export async function sendParts(
  origin: string,
  prefix: string,
  spec: Upload,
  blob: Blob,
  options: TransferControl,
  transport?: Transport,
) {
  if (spec.size !== blob.size || blob.size > fileLimit)
    throw new RequestError(413, 'File exceeds the transfer limit.')
  const call = async <T>(route: string, init: RequestInit) => {
    await options.beforeSend?.()
    const timeout = AbortSignal.timeout(150000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    signal.throwIfAborted()
    const response = await api(origin, prefix + '/transfers' + route, { ...init, signal }, transport)
    return (await response.json()) as T
  }
  const payload = { method: 'POST', body: JSON.stringify(spec) }
  const state = await call<Session>('', payload)
  const count = Math.ceil(blob.size / chunkBytes),
    existing = received(state, count)
  let sent = [...existing].reduce((n, i) => n + partSize(blob.size, i), 0)
  options.progress?.(sent, blob.size)
  for (let part = 0; part < count; part++) {
    options.signal?.throwIfAborted()
    if (existing.has(part)) continue
    const data = blob.slice(part * chunkBytes, (part + 1) * chunkBytes)
    const ack = await call<{ part: number }>('/' + state.token + '/' + part, {
      method: 'PUT',
      body: data,
      headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': await sha(data) },
    })
    if (ack.part !== part) throw Error('Missing upload confirmation. Retry to resume.')
    sent += data.size
    options.progress?.(sent, blob.size)
  }
  options.signal?.throwIfAborted()
  return call<RemoteFile>('/' + state.token + '/finish', payload)
}
