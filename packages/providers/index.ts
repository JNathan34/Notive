import { sendParts, threshold, fileLimit } from './upload.ts'
import type { Cloud, Connection, RemoteFile } from '../types/index.ts'
import { accountTransport, api, json, RequestError, type Transport } from './http.ts'
import { sha } from '../core/bytes.ts'
import { checkTree, pathOf } from '../security/paths.ts'
export interface Capabilities {
  conditional: 'revision' | 'preflight'
  move: 'conditional' | 'preflight' | 'unsupported'
  recoverable: boolean
  history: boolean
  changes: 'cursor' | 'scan'
  quota: boolean
  batch: boolean
}
export interface Health {
  account: string
  free?: number
  used?: number
  capabilities: Capabilities
}
export interface ScanOptions {
  verifyContents?: boolean
  signal?: AbortSignal
}
export interface Listing {
  folders?: string[]
  files: RemoteFile[]
  removed: string[]
  complete: boolean
  cursor?: string
  incremental?: boolean
}
export type TransferControl = {
  signal?: AbortSignal
  beforeSend?: () => Promise<void>
  progress?: (received: number, total: number) => void
}
export interface Provider {
  readonly capabilities: Capabilities
  matches?(connection: Connection): boolean
  health(): Promise<Health>
  list(cursor?: string, options?: ScanOptions): Promise<Listing>
  read(file: RemoteFile, options?: TransferControl): Promise<Blob>
  write(
    path: string,
    data: Blob,
    expected: RemoteFile | undefined,
    operation: string,
    options?: TransferControl,
  ): Promise<RemoteFile>
  move(file: RemoteFile, path: string, operation: string): Promise<RemoteFile>
  trash(file: RemoteFile, operation: string): Promise<void>
  history?(file: RemoteFile): Promise<RemoteFile[]>
  folder?(path: string): Promise<void>
}
export const serverCapabilities: Capabilities = {
  conditional: 'revision',
  move: 'conditional',
  recoverable: true,
  history: true,
  changes: 'scan',
  quota: true,
  batch: false,
}
export const cloudCapabilities: Record<Cloud, Capabilities> = {
  dropbox: {
    conditional: 'revision',
    move: 'preflight',
    recoverable: true,
    changes: 'cursor',
    quota: true,
    batch: false,
    history: true,
  },
  google: {
    conditional: 'preflight',
    move: 'preflight',
    recoverable: true,
    changes: 'cursor',
    quota: true,
    batch: false,
    history: false,
  },
  onedrive: {
    conditional: 'preflight',
    move: 'conditional',
    recoverable: true,
    changes: 'scan',
    quota: false,
    batch: false,
    history: false,
  },
}
export function validateListing(list: Listing) {
  if (
    list.complete !== true ||
    !Array.isArray(list.files) ||
    !Array.isArray(list.removed) ||
    list.removed.some((id) => typeof id !== 'string' || !id) ||
    (typeof list.incremental !== 'undefined' && typeof list.incremental !== 'boolean')
  )
    throw Error('Incomplete listing. No changes were applied.')
  const ids = new Set(list.removed)
  if (ids.size !== list.removed.length)
    throw Error('Duplicate deletion record. Retry the full listing.')
  for (const file of list.files) {
    if (
      !file ||
      typeof file.id !== 'string' ||
      !file.id ||
      typeof file.rev !== 'string' ||
      !file.rev ||
      !Number.isSafeInteger(file.modified) ||
      (file.hash !== undefined && !/^[0-9a-f]{64}$/.test(file.hash)) ||
      file.size < 0 ||
      !Number.isSafeInteger(file.size) ||
      ids.has(file.id) ||
      pathOf(file.path) !== file.path
    )
      throw Error('Remote listing contains invalid or duplicate files.')
    ids.add(file.id)
  }
  if (
    list.folders !== undefined &&
    (!Array.isArray(list.folders) || list.folders.some((p) => pathOf(p) !== p))
  )
    throw Error('Invalid folder listing.')
  checkTree([
    ...list.files.map((f) => ({ path: f.path, kind: 'file' })),
    ...(list.folders ?? []).map((path) => ({ path, kind: 'folder' })),
  ])
}
export async function verifiedRead(
  provider: Provider,
  file: RemoteFile,
  options: TransferControl = {},
) {
  if (file.size > 96 * 1024 * 1024)
    throw Error('Remote file is too large for this device. Use a separate backup to retrieve it.')
  options.signal?.throwIfAborted()
  const blob = await provider.read(file, options)
  options.signal?.throwIfAborted()
  const hash = await sha(blob)
  if (file.size !== blob.size || (file.hash && file.hash !== hash))
    throw Error('Downloaded data failed integrity verification. Retry to retrieve a clean copy.')
  return { blob, hash }
}
export class HttpProvider implements Provider {
  readonly capabilities: Capabilities
  readonly connection: Connection
  readonly prefix: string
  private transport?: Transport
  constructor(c: Connection, capabilities: Capabilities, transport?: Transport) {
    if (c.provider === 'directory') throw Error('Device folders never use the network API.')
    this.transport =
      c.provider === 'server' ? transport : accountTransport(c.provider, c.account, transport, c.linkId)
    this.connection = c
    this.capabilities = capabilities
    this.prefix =
      (c.provider === 'server' ? '' : '/cloud/' + c.provider) + '/vaults/' + encodeURIComponent(c.root)
  }
  matches(c: Connection) {
    const b = this.connection
    return (
      c.provider === b.provider &&
      c.root === b.root &&
      c.origin === b.origin &&
      c.account === b.account &&
      c.linkId === b.linkId
    )
  }
  private async call<T>(path: string, body?: unknown) {
    return json<T>(this.connection.origin, this.prefix + path, body, this.transport)
  }
  health() {
    return this.call<Health>('/health')
  }
  async list(cursor?: string, options: ScanOptions = {}) {
    if (options.verifyContents) cursor = undefined
    const files: RemoteFile[] = [],
      removed: string[] = [],
      folders: string[] = []
    const seen = new Set<string>()
    let page: string | undefined
    let incremental: boolean | undefined
    for (let n = 0; n < 1000; n++) {
      options.signal?.throwIfAborted()
      const r: Listing & { next?: string } = await this.call('/sync/list', { cursor, page })
      validateListing(r)
      if ((r.incremental && !cursor) || (n && incremental !== !!r.incremental))
        throw Error('Inconsistent listing. Retry a full scan.')
      incremental = !!r.incremental
      if (r.folders) folders.push(...r.folders)
      files.push(...r.files)
      removed.push(...r.removed)
      if (files.length > 60000 || folders.length > 60000 || removed.length > 60000)
        throw Error('Listing exceeds the vault limit.')
      if (r.next === undefined) {
        const result = {
          ...r,
          files,
          removed,
          folders: r.folders || folders.length ? folders : undefined,
        }
        validateListing(result)
        return result
      }
      if (typeof r.next !== 'string' || !r.next) throw Error('Invalid listing page.')
      if (seen.has(r.next)) throw Error('Repeated provider page. Retry later.')
      seen.add(r.next)
      page = r.next
    }
    throw Error('Listing exceeded the pagination limit. Split this vault before syncing.')
  }
  async read(f: RemoteFile, options: TransferControl = {}) {
    const limit = AbortSignal.timeout(120000)
    const signal = options.signal ? AbortSignal.any([limit, options.signal]) : limit
    const resp = await api(
      this.connection.origin,
      this.prefix + '/sync/read',
      { method: 'POST', body: JSON.stringify({ file: f }), signal },
      this.transport,
    )
    const digest = resp.headers.get('x-content-sha256')
    const reader = resp.body?.getReader()
    if (!reader) throw Error('The server did not return a file stream.')
    const parts: Uint8Array<ArrayBuffer>[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 96 * 1024 * 1024 || total > f.size) {
          await reader.cancel()
          throw Error('Unexpected download size. Retry sync.')
        }
        parts.push(new Uint8Array(value))
        options.progress?.(total, f.size)
      }
    } finally {
      reader.releaseLock()
    }
    const blob = new Blob(parts)
    if (!digest || digest !== (await sha(blob)))
      throw Error('File checksum mismatch. No changes applied.')
    return blob
  }
  async write(
    path: string,
    data: Blob,
    expected: RemoteFile | undefined,
    operation: string,
    options: TransferControl = {},
  ) {
    if (data.size > fileLimit) throw new RequestError(413, 'Files can be up to 96 MiB.')
    options.signal?.throwIfAborted()
    const digest = await sha(data)
    if (data.size >= threshold)
      return sendParts(
        this.connection.origin,
        this.prefix,
        {
          path: pathOf(path),
          operation,
          size: data.size,
          hash: digest,
          id: expected?.id,
          rev: expected?.rev,
        },
        data,
        options,
        this.transport,
      )
    const timeout = AbortSignal.timeout(120000)
    options.progress?.(0, data.size)
    const query = new URLSearchParams({ path: pathOf(path), operation })
    if (expected) {
      query.set('id', expected.id)
      query.set('rev', expected.rev)
    }
    await options.beforeSend?.()
    options.signal?.throwIfAborted()
    const res = await api(
      this.connection.origin,
      this.prefix + '/sync/write?' + query,
      {
        method: 'PUT',
        body: data,
        headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': digest },
        signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
      },
      this.transport,
    )
    options.progress?.(data.size, data.size)
    return res.json() as Promise<RemoteFile>
  }
  move(file: RemoteFile, path: string, operation: string) {
    return this.call<RemoteFile>('/sync/move', { file, path, operation })
  }
  async trash(file: RemoteFile, operation: string) {
    await this.call('/sync/trash', { file, operation })
  }
  folder(path: string) {
    return this.call<void>('/folders', { path })
  }
  history(file: RemoteFile) {
    return this.call<RemoteFile[]>('/history', { file })
  }
}
export const isAuthError = (e: unknown) =>
  e instanceof RequestError && (e.status === 401 || e.status === 403)
