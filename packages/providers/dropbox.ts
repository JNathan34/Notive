import { fold, foldersOf, leaf, pathOf, segment } from '../security/paths.ts'
import type { RemoteFile } from '../types/index.ts'
import { sha } from '../core/bytes.ts'
import {
  checked,
  checkRevision,
  checkSize,
  quotaBytes,
  readFile,
  remaining,
  validCursor,
  type Send,
  type CloudAccount,
} from './cloud.ts'
import { RequestError } from './http.ts'
import { cloudCapabilities, validateListing } from './index.ts'
import type { Capabilities, Listing, Provider } from './index.ts'
type Meta = {
  '.tag'?: string
  id: string
  name: string
  path_display: string
  rev: string
  size: number
  server_modified: string
  content_hash?: string
  is_downloadable?: boolean
  sharing_info?: { traverse_only?: boolean; no_access?: boolean }
}
type Page = { entries: Meta[]; has_more: boolean; cursor: string }
type Allocation = {
  '.tag'?: string
  allocated?: number
  used?: number
  user_within_team_space_allocated?: number
  user_within_team_space_used_cached?: number
  user_within_team_space_limit_type?: { '.tag': string }
}
function available(allocation: Allocation = {}, used?: number) {
  const total = quotaBytes(allocation.allocated)
  if (!allocation['.tag'] || allocation['.tag'] === 'individual') return remaining(total, used)
  if (allocation['.tag'] !== 'team') return undefined
  const shared = remaining(total, quotaBytes(allocation.used))
  if (shared === undefined || allocation.user_within_team_space_limit_type?.['.tag'] !== 'stop_sync')
    return shared
  // Dropbox uses zero for an unlimited member allocation. Advisory limits
  // (alert_only) do not constrain the team's actual available capacity.
  const cap = quotaBytes(allocation.user_within_team_space_allocated)
  if (cap === 0) return shared
  const personal = remaining(cap, quotaBytes(allocation.user_within_team_space_used_cached) ?? used)
  return personal === undefined ? undefined : Math.min(personal, shared)
}
const rpc = 'https://api.dropboxapi.com/2/',
  content = 'https://content.dropboxapi.com/2/files/'
function checkId(id: string) {
  if (typeof id !== 'string' || !/^id:[a-z0-9_-]{1,252}$/i.test(id))
    throw new RequestError(400, 'Invalid Dropbox item identity.')
}
function accessible(m: Meta) {
  checkId(m.id)
  if (m.sharing_info?.traverse_only || m.sharing_info?.no_access)
    throw new RequestError(403, 'Dropbox only allows partial access to this folder. Check permissions.')
}
function topFolder(m: Meta) {
  accessible(m)
  if (m.path_display !== '/' + segment(m.name))
    throw new RequestError(404, 'Select a folder directly inside the Dropbox app folder.')
  return { id: m.id, name: m.name }
}
const ascii = (value: unknown) =>
  JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  )
export async function dropboxHash(blob: Blob) {
  const size = 4 * 1024 * 1024
  const chunks = new Uint8Array(Math.ceil(blob.size / size) * 32)
  for (let off = 0; off < blob.size; off += size)
    chunks.set(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', await blob.slice(off, off + size).arrayBuffer()),
      ),
      (off / size) * 32,
    )
  return sha(chunks)
}
export class DropboxAccount implements CloudAccount {
  kind = 'dropbox' as const
  send: Send
  owner: string
  constructor(send: Send, owner: string) {
    this.send = send
    this.owner = owner
  }
  private async call<T>(route: string, body: unknown): Promise<T> {
    const r = await checked(
      await this.send(rpc + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
    return (await r.json()) as T
  }
  private async pages(root: string, recursive: boolean, cursor?: string, includeDeleted = recursive) {
    const result: Meta[] = [],
      seen = new Set<string>()
    if (cursor !== undefined) {
      if (!validCursor(cursor)) throw new RequestError(410, 'Invalid Dropbox cursor.')
      seen.add(cursor)
    }
    let next = cursor
    for (let i = 0; i < 1000; i++) {
      const page: Page = next
        ? await this.call('files/list_folder/continue', { cursor: next })
        : await this.call('files/list_folder', {
            path: root,
            recursive,
            include_deleted: includeDeleted,
            include_non_downloadable_files: true,
            limit: 1000,
          })
      if (
        !Array.isArray(page.entries) ||
        !validCursor(page.cursor) ||
        typeof page.has_more !== 'boolean'
      )
        throw new RequestError(502, 'Incomplete Dropbox listing. Retry the scan.')
      if (result.length + page.entries.length > 60000)
        throw new RequestError(413, 'Split this Dropbox folder before syncing.')
      for (const entry of page.entries) {
        if (entry['.tag'] === 'file' || entry['.tag'] === 'folder') accessible(entry)
        else if (entry['.tag'] !== 'deleted' || !includeDeleted)
          throw new RequestError(409, 'Unexpected item in the Dropbox listing. Retry the scan.')
      }
      result.push(...page.entries)
      if (!page.has_more) return { entries: result, cursor: page.cursor }
      if (seen.has(page.cursor))
        throw new RequestError(cursor ? 410 : 502, 'Repeated Dropbox cursor. Retry the scan.')
      seen.add(page.cursor)
      next = page.cursor
    }
    throw new RequestError(cursor ? 410 : 413, 'Too many Dropbox listing pages. Check the vault size.')
  }
  async roots() {
    const roots = (await this.pages('', false)).entries
      .filter((e) => e['.tag'] === 'folder')
      .map(topFolder)
    if (
      new Set(roots.map((r) => r.id)).size !== roots.length ||
      new Set(roots.map((r) => fold(r.name))).size !== roots.length
    )
      throw new RequestError(409, 'Dropbox returned ambiguous vault folders. Retry the listing.')
    return roots
  }
  async create(name: string) {
    const m = await this.call<{ metadata: Meta }>('files/create_folder_v2', {
      path: '/' + segment(name),
      autorename: false,
    })
    const created = topFolder(m.metadata)
    if (created.name !== segment(name) || (m.metadata['.tag'] && m.metadata['.tag'] !== 'folder'))
      throw new RequestError(409, 'The Dropbox folder was not created as expected.')
    return created
  }
  async open(id: string): Promise<Provider> {
    checkId(id)
    const rootPath = async () => {
      const root = await this.call<Meta>('files/get_metadata', { path: id })
      if (root['.tag'] !== 'folder' || topFolder(root).id !== id)
        throw new RequestError(
          404,
          'Dropbox vault folder is missing or moved. Reconnect the original folder.',
        )
      return root.path_display
    }
    const prefix = await rootPath()
    const verifyRoot = async () => {
      if ((await rootPath()) !== prefix)
        throw new RequestError(409, 'The Dropbox vault moved. Reopen the original folder.')
    }
    const path = (p: string) => prefix + '/' + pathOf(p)
    const local = (m: Meta) => {
      accessible(m)
      if (!m.path_display || !m.path_display.toLowerCase().startsWith(prefix.toLowerCase() + '/'))
        throw new RequestError(409, 'Dropbox returned an entry outside this vault. Retry the scan.')
      const raw = m.path_display.split('/').slice(2).join('/')
      const path = pathOf(raw)
      if (raw !== path || leaf(raw) !== m.name)
        throw new RequestError(400, 'Check Dropbox file names before syncing.')
      return path
    }
    const metadata = (m: Meta): RemoteFile => {
      if (m.is_downloadable === false || (m['.tag'] && m['.tag'] !== 'file'))
        throw new RequestError(400, 'Unsupported Dropbox document. Export it as a regular file first.')
      if (
        !validCursor(m.rev) ||
        m.rev.length > 1024 ||
        !Number.isSafeInteger(m.size) ||
        m.size < 0 ||
        !Number.isSafeInteger(Date.parse(m.server_modified))
      )
        throw new RequestError(
          409,
          'Dropbox returned incomplete file metadata. Refresh before syncing.',
        )
      return {
        id: m.id,
        rev: m.rev,
        path: local(m),
        size: m.size,
        modified: Date.parse(m.server_modified),
      }
    }
    const check = async (f: RemoteFile) => {
      const m = await this.call<Meta>('files/get_metadata', { path: path(f.path) })
      checkRevision(metadata(m), f)
      return m
    }
    const ensure = async (dir: string) => {
      const target = path(dir)
      let m: Meta
      try {
        // Avoid a failed write for every existing parent of every new file.
        m = await this.call<Meta>('files/get_metadata', { path: target })
        if (m['.tag'] !== 'folder') throw new RequestError(409, 'A conflicting file already exists.')
      } catch (error) {
        if (!(error instanceof RequestError && error.status === 404)) throw error
        await verifyRoot()
        // A competing create causes a conflict. Retry through the next listing
        // rather than masking missing permissions or a quota error.
        m = (
          await this.call<{ metadata: Meta }>('files/create_folder_v2', {
            path: target,
            autorename: false,
          })
        ).metadata
      }
      if ((m['.tag'] && m['.tag'] !== 'folder') || local(m) !== dir)
        throw new RequestError(409, 'A conflicting folder already exists.')
    }
    const parents = async (p: string) => {
      for (const f of foldersOf(p)) await ensure(f)
    }
    const capabilities: Capabilities = { ...cloudCapabilities.dropbox }
    return {
      capabilities,
      health: async () => {
        const space = await this.call<{ used: number; allocation: Allocation }>(
          'users/get_space_usage',
          null,
        )
        const used = quotaBytes(space.used)
        return {
          account: this.owner,
          used,
          free: available(space.allocation, used),
          capabilities,
        }
      },
      list: async (cursor, options): Promise<Listing> => {
        if (options?.verifyContents) cursor = undefined
        options?.signal?.throwIfAborted()
        const out = await this.pages(id, true, cursor)
        // Dropbox delete notifications carry a path only. Re-enumerate to distinguish
        // deletes from moves. Keep the deletion-aware cursor from before the clean
        // scan so changes during the scan are checked again on the next poll.
        const refresh = out.entries.some(
          (m) => m['.tag'] === 'deleted' || (cursor && m['.tag'] === 'folder'),
        )
        const entries = refresh ? (await this.pages(id, true, undefined, false)).entries : out.entries
        const incremental = !!cursor && !refresh
        const latest = new Map<string, RemoteFile>()
        const folders: string[] = []
        const identities = new Set<string>()
        for (const m of entries) {
          if (!incremental && identities.has(m.id))
            throw new RequestError(409, 'A Dropbox item moved during the scan. Retry.')
          identities.add(m.id)
          // A recursive listing by ID can include the starting folder itself.
          // Only the exact, accessible root is a marker. Never treat its ID as a child.
          if (m.id === id) {
            if (m['.tag'] === 'folder' && m.path_display === prefix && m.name === prefix.slice(1))
              continue
            throw new RequestError(409, 'The Dropbox vault changed during the scan. Reopen it.')
          }
          if (m['.tag'] === 'file') latest.set(m.id, metadata(m))
          else folders.push(local(m))
        }
        const listing = {
          folders: incremental ? undefined : folders,
          files: [...latest.values()],
          removed: [],
          complete: true,
          cursor: out.cursor,
          incremental,
        }
        validateListing(listing)
        await verifyRoot()
        options?.signal?.throwIfAborted()
        return listing
      },
      read: async (f, options) => {
        options?.signal?.throwIfAborted()
        await verifyRoot()
        const r = await checked(
          await this.send(content + 'download', {
            method: 'POST',
            headers: { 'Dropbox-API-Arg': ascii({ path: path(f.path) }) },
            signal: options?.signal,
          }),
        )
        let info: Meta
        try {
          info = JSON.parse(r.headers.get('Dropbox-API-Result') ?? 'null') as Meta
          if (!info) throw new RequestError(502, 'Missing Dropbox revision on download.')
          checkRevision(metadata(info), f)
        } catch (error) {
          await r.body?.cancel()
          throw error
        }
        const blob = await readFile(r, info.size)
        if (!info.content_hash || info.content_hash !== (await dropboxHash(blob)))
          throw new RequestError(502, 'Dropbox checksum mismatch. Download cancelled.')
        await verifyRoot()
        return blob
      },
      write: async (p, data, expected, _operation, options) => {
        options?.signal?.throwIfAborted()
        checkSize(data.size)
        path(p)
        const hash = await dropboxHash(data)
        await verifyRoot()
        if (expected) {
          if (p !== expected.path) throw new RequestError(400, 'Use a move operation first.')
          await check(expected)
        } else await parents(p)
        const args = {
          path: path(p),
          mode: expected ? { '.tag': 'update', update: expected.rev } : 'add',
          strict_conflict: true,
          autorename: false,
          mute: true,
          content_hash: hash,
        }
        await options?.beforeSend?.()
        if (!expected && p.includes('/')) await verifyRoot()
        options?.signal?.throwIfAborted()
        const r = await checked(
          await this.send(content + 'upload', {
            method: 'POST',
            body: data,
            signal: options?.signal,
            headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': ascii(args) },
          }),
        )
        const m = (await r.json()) as Meta
        if (
          m.content_hash !== args.content_hash ||
          m.size !== data.size ||
          local(m) !== p ||
          (expected && m.id !== expected.id)
        )
          throw new RequestError(409, 'Dropbox write verification failed. Refresh to compare.')
        return metadata(m)
      },
      move: async (f, p) => {
        path(p)
        await verifyRoot()
        await check(f)
        await parents(p)
        await verifyRoot()
        await check(f)
        const m = await this.call<{ metadata: Meta }>('files/move_v2', {
          from_path: f.id,
          to_path: path(p),
          autorename: false,
        })
        if (m.metadata.id !== f.id || local(m.metadata) !== p)
          throw new RequestError(409, 'Dropbox move returned a different identity or destination.')
        return metadata(m.metadata)
      },
      trash: async (f) => {
        await verifyRoot()
        await check(f)
        const result = await this.call<{ metadata: Meta }>('files/delete_v2', {
          path: path(f.path),
          parent_rev: f.rev,
        })
        checkRevision(metadata(result.metadata), f)
      },
      history: async (f) => {
        await verifyRoot()
        await check(f)
        return (
          await this.call<{ entries: Meta[] }>('files/list_revisions', {
            path: f.id,
            mode: 'id',
            limit: 50,
          })
        ).entries.map((m) => {
          if (m.id !== f.id) throw new RequestError(409, 'Dropbox returned unrelated revision history.')
          return metadata(m)
        })
      },
      folder: async (p) => {
        path(p)
        await verifyRoot()
        await parents(p)
        await ensure(p)
      },
    }
  }
}
