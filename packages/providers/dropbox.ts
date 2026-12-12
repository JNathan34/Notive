import { fold, foldersOf, pathOf, segment } from '../security/paths.ts'
import type { RemoteFile } from '../types/index.ts'
import { sha } from '../core/bytes.ts'
import { checked, checkRevision, type Send, type CloudAccount } from './cloud.ts'
import { RequestError } from './http.ts'
import { cloudCapabilities } from './index.ts'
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
}
type Page = { entries: Meta[]; has_more: boolean; cursor: string }
const rpc = 'https://api.dropboxapi.com/2/',
  content = 'https://content.dropboxapi.com/2/files/'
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
  private async pages(root: string, recursive: boolean, cursor?: string) {
    const result: Meta[] = [],
      seen = new Set<string>()
    let next = cursor
    for (let i = 0; i < 1000; i++) {
      const page: Page = next
        ? await this.call('files/list_folder/continue', { cursor: next })
        : await this.call('files/list_folder', {
            path: root,
            recursive,
            include_deleted: false,
            include_non_downloadable_files: true,
            limit: 1000,
          })
      if (!Array.isArray(page.entries) || !page.cursor || typeof page.has_more !== 'boolean')
        throw Error('Incomplete Dropbox listing.')
      result.push(...page.entries)
      if (!page.has_more) return { entries: result, cursor: page.cursor }
      if (seen.has(page.cursor)) throw Error('Repeated Dropbox cursor.')
      seen.add(page.cursor)
      next = page.cursor
    }
    throw Error('Too many Dropbox listing pages.')
  }
  async roots() {
    return (await this.pages('', false)).entries
      .filter((e) => e['.tag'] === 'folder')
      .map((m) => ({ id: m.id, name: segment(m.name) }))
  }
  async create(name: string) {
    const m = await this.call<{ metadata: Meta }>('files/create_folder_v2', {
      path: '/' + segment(name),
      autorename: false,
    })
    return { name: m.metadata.name, id: m.metadata.id }
  }
  async open(id: string): Promise<Provider> {
    const root = await this.call<Meta>('files/get_metadata', { path: id })
    if (root['.tag'] !== 'folder' || root.id !== id || root.path_display !== '/' + segment(root.name))
      throw Error('Dropbox vault folder is missing or moved. Reconnect the original folder.')
    const prefix = root.path_display
    const path = (p: string) => prefix + '/' + pathOf(p)
    const local = (m: Meta) => {
      if (!m.path_display || !fold(m.path_display).startsWith(fold(prefix) + '/'))
        throw Error('Dropbox returned an entry outside this vault.')
      return pathOf(m.path_display.split('/').slice(2).join('/'))
    }
    const metadata = (m: Meta): RemoteFile => {
      if (m.is_downloadable === false)
        throw Error('Unsupported Dropbox document. Export it as a regular file first.')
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
      const r = await this.send(rpc + 'files/create_folder_v2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target, autorename: false }),
      })
      if (r.status === 409) {
        const m = await this.call<Meta>('files/get_metadata', { path: target })
        if (m['.tag'] !== 'folder' || local(m) !== dir)
          throw new RequestError(409, 'A conflicting folder already exists.')
      } else await checked(r)
    }
    const parents = async (p: string) => {
      for (const f of foldersOf(p)) await ensure(f)
    }
    const capabilities: Capabilities = { ...cloudCapabilities.dropbox }
    return {
      capabilities,
      health: async () => {
        const space = await this.call<{ used: number; allocation: { allocated?: number } }>(
          'users/get_space_usage',
          null,
        )
        const allocated = space.allocation.allocated
        return {
          account: this.owner,
          used: space.used,
          free: allocated !== undefined ? Math.max(0, allocated - space.used) : undefined,
          capabilities,
        }
      },
      list: async (cursor?: string): Promise<Listing> => {
        const out = await this.pages(id, true, cursor)
        // Dropbox delete notifications carry a path only. Re-enumerate to distinguish
        // deletes from moves. The planner requires review for an unexplained absence.
        if (cursor && out.entries.some((m) => m['.tag'] === 'deleted' || m['.tag'] === 'folder')) {
          const full = await this.pages(id, true)
          return {
            folders: full.entries.filter((e) => e['.tag'] === 'folder').map(local),
            files: full.entries.filter((e) => e['.tag'] === 'file').map(metadata),
            removed: [],
            complete: true,
            cursor: full.cursor,
          }
        }
        const latest = new Map<string, RemoteFile>()
        for (const m of out.entries) if (m['.tag'] === 'file') latest.set(m.id, metadata(m))
        return {
          folders: cursor ? undefined : out.entries.filter((e) => e['.tag'] === 'folder').map(local),
          files: [...latest.values()],
          removed: [],
          complete: true,
          cursor: out.cursor,
          incremental: !!cursor,
        }
      },
      read: async (f) => {
        const r = await checked(
          await this.send(content + 'download', {
            method: 'POST',
            headers: { 'Dropbox-API-Arg': ascii({ path: path(f.path) }) },
          }),
        )
        const info = JSON.parse(r.headers.get('Dropbox-API-Result') ?? 'null') as Meta | null
        if (!info) throw Error('Missing Dropbox revision on download.')
        checkRevision(metadata(info), f)
        const blob = await r.blob()
        if (!info.content_hash || info.content_hash !== (await dropboxHash(blob)))
          throw Error('Dropbox checksum mismatch. Download cancelled.')
        return blob
      },
      write: async (p, data, expected) => {
        if (expected) {
          if (p !== expected.path) throw Error('Move separately.')
          await check(expected)
        } else await parents(p)
        const args = {
          path: path(p),
          mode: expected ? { '.tag': 'update', update: expected.rev } : 'add',
          strict_conflict: true,
          autorename: false,
          mute: true,
          content_hash: await dropboxHash(data),
        }
        const r = await checked(
          await this.send(content + 'upload', {
            method: 'POST',
            body: data,
            headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': ascii(args) },
          }),
        )
        const m = (await r.json()) as Meta
        if (m.content_hash !== args.content_hash || (expected && m.id !== expected.id))
          throw Error('Dropbox write verification failed.')
        return metadata(m)
      },
      move: async (f, p) => {
        await parents(p)
        await check(f)
        const m = await this.call<{ metadata: Meta }>('files/move_v2', {
          from_path: f.id,
          to_path: path(p),
          autorename: false,
        })
        if (m.metadata.id !== f.id) throw Error('Dropbox move returned a different identity.')
        return metadata(m.metadata)
      },
      trash: async (f) => {
        await check(f)
        await this.call('files/delete_v2', { path: path(f.path), parent_rev: f.rev })
      },
      history: async (f) => {
        await check(f)
        return (
          await this.call<{ entries: Meta[] }>('files/list_revisions', {
            path: f.id,
            mode: 'id',
            limit: 50,
          })
        ).entries.map(metadata)
      },
      folder: async (p) => {
        await parents(p)
        await ensure(p)
      },
    }
  }
}
