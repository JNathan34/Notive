import { checked, cloudId, quotaBytes, readFile, remaining, validCursor, type Send } from './cloud.ts'
import { cloudItem, TreeAccount, type CloudItem } from './tree.ts'
import { cloudCapabilities } from './index.ts'
import type { Capabilities } from './index.ts'
import { id, mediaType } from '../core/bytes.ts'
import { brand } from '../ui/brand.ts'
import { RequestError } from './http.ts'

const root = 'https://www.googleapis.com/drive/v3'
const folderMime = 'application/vnd.google-apps.folder'
const fields =
  'id,name,mimeType,parents,version,headRevisionId,modifiedTime,size,sha256Checksum,trashed,capabilities(canListChildren,canDownload)'
interface File {
  id: string
  name: string
  mimeType: string
  parents?: string[]
  version: string
  headRevisionId?: string
  modifiedTime: string
  size?: string
  sha256Checksum?: string
  trashed?: boolean
  capabilities?: { canListChildren?: boolean; canDownload?: boolean }
}
function item(f: File): CloudItem {
  if (
    (f.mimeType === folderMime ? f.capabilities?.canListChildren : f.capabilities?.canDownload) ===
    false
  )
    throw new RequestError(
      403,
      'Drive blocked access to a folder or file. Check permissions before syncing.',
    )
  if (f.trashed || (f.mimeType.startsWith('application/vnd.google-apps.') && f.mimeType !== folderMime))
    throw new RequestError(
      400,
      'A trashed file, Google-native document or shortcut prevents sync. Review the folder in Drive.',
    )
  // Drive increments version even for invisible server-side changes. A read
  // immediately after a successful upload can therefore see a different version.
  // Only blob files have a content revision. Folders and older responses still
  // use version. TreeAccount checks identity, parent and path separately.
  const head = f.mimeType === folderMime ? undefined : f.headRevisionId
  if (
    !f.id ||
    !f.version ||
    (head !== undefined && (typeof head !== 'string' || !head || /\s/u.test(head))) ||
    !Array.isArray(f.parents) ||
    f.parents.length !== 1 ||
    (f.mimeType !== folderMime && (typeof f.size !== 'string' || !/^\d+$/.test(f.size)))
  )
    throw new RequestError(502, 'Drive omitted required metadata. Retry the listing.')
  return cloudItem({
    id: f.id,
    name: f.name,
    folder: f.mimeType === folderMime,
    parent: f.parents[0],
    rev: head === undefined ? String(f.version) : 'head:' + head,
    size: Number(f.size ?? 0),
    modified: Date.parse(f.modifiedTime),
    hash: f.sha256Checksum?.toLowerCase(),
  })
}
export class GoogleAccount extends TreeAccount {
  readonly kind = 'google' as const
  readonly capabilities: Capabilities = { ...cloudCapabilities.google }
  send: Send
  owner: string
  appName: string
  constructor(send: Send, owner: string, appName = brand.name) {
    super()
    this.send = send
    this.owner = owner
    this.appName = appName
  }
  private async call<T>(route: string, query: Record<string, string>, method = 'GET', body?: unknown) {
    const url = root + route + '?' + new URLSearchParams(query)
    const response = await checked(
      await this.send(url, {
        method,
        ...(body
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      }),
    )
    return (await response.json()) as T
  }
  private async find(q: string) {
    const files: CloudItem[] = [],
      seen = new Set<string>()
    let pageToken = ''
    for (let i = 0; i < 1000; i++) {
      const page = await this.call<{
        files: File[]
        nextPageToken?: string
        incompleteSearch?: boolean
      }>('/files', {
        q: q + ' and trashed=false',
        spaces: 'drive',
        fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
        pageSize: '1000',
        ...(pageToken ? { pageToken } : {}),
      })
      if (
        (page.incompleteSearch !== undefined && page.incompleteSearch !== false) ||
        !Array.isArray(page.files)
      )
        throw new RequestError(502, 'Google Drive returned an incomplete search. Retry the listing.')
      if (files.length + page.files.length > 60000)
        throw new RequestError(413, 'Split this cloud folder before syncing.')
      files.push(...page.files.map(item))
      if (page.nextPageToken === undefined) return files
      if (!validCursor(page.nextPageToken) || seen.has(page.nextPageToken))
        throw new RequestError(502, 'Missing or repeated Drive page token. Retry the listing.')
      seen.add(page.nextPageToken)
      pageToken = page.nextPageToken
    }
    throw new RequestError(413, 'Drive scan exceeded the page limit. Split this folder.')
  }
  async home(create = false) {
    // Discovery and reconnect must never replace a missing app folder.
    const query = `mimeType='${folderMime}' and appProperties has { key='folioHome' and value='v1' }`
    const matches = await this.find(query)
    if (matches.length > 1 || matches.some((f) => !f.folder))
      throw new RequestError(400, 'Review the application folders in Drive before connecting.')
    if (matches.length || !create) return matches[0]?.id
    const created = item(
      await this.call<File>('/files', { fields }, 'POST', {
        name: this.appName,
        mimeType: folderMime,
        appProperties: { folioHome: 'v1' },
      }),
    )
    const verified = await this.find(query)
    if (!created.folder || verified.length !== 1 || verified[0].id !== created.id)
      throw new RequestError(409, 'Drive app folder creation needs review. Refresh before continuing.')
    return created.id
  }
  async health() {
    const quota = await this.call<{ storageQuota?: { limit?: string; usage?: string } }>('/about', {
      fields: 'storageQuota(limit,usage)',
    })
    const { limit, usage } = quota.storageQuota ?? {}
    const used = quotaBytes(usage)
    return {
      account: this.owner,
      used,
      free: remaining(quotaBytes(limit), used),
      capabilities: this.capabilities,
    }
  }
  async children(parent: string) {
    cloudId(parent)
    return this.find("'" + parent + "' in parents")
  }
  async get(id: string) {
    return item(await this.call<File>('/files/' + cloudId(id), { fields }))
  }
  async mkdir(parent: string, name: string) {
    return item(
      await this.call<File>('/files', { fields }, 'POST', {
        parents: [parent],
        name,
        mimeType: folderMime,
      }),
    )
  }
  async probe(_root: string, cursor?: string) {
    if (cursor === undefined) {
      const r = await this.call<{ startPageToken: string }>('/changes/startPageToken', {})
      if (!validCursor(r.startPageToken))
        throw new RequestError(502, 'Missing Drive cursor. Retry the listing.')
      return { cursor: r.startPageToken, unchanged: false }
    }
    try {
      if (!validCursor(cursor)) throw new RequestError(410, 'Invalid Drive cursor.')
      const seen = new Set([cursor])
      let pageToken = cursor,
        changed = false
      for (let n = 0; n < 1000; n++) {
        const p = await this.call<{
          changes: { fileId: string }[]
          nextPageToken?: string
          newStartPageToken?: string
        }>('/changes', {
          pageToken,
          pageSize: '1000',
          spaces: 'drive',
          fields: 'nextPageToken,newStartPageToken,changes(fileId,removed)',
        })
        if (!Array.isArray(p.changes))
          throw new RequestError(410, 'Missing Drive changes. Start a fresh scan.')
        changed ||= p.changes.length > 0
        if (p.nextPageToken === undefined && validCursor(p.newStartPageToken))
          return { cursor: p.newStartPageToken, unchanged: !changed }
        if (
          p.newStartPageToken !== undefined ||
          !validCursor(p.nextPageToken) ||
          seen.has(p.nextPageToken)
        )
          throw new RequestError(410, 'Missing or repeated Drive cursor. Start a fresh scan.')
        seen.add(p.nextPageToken)
        pageToken = p.nextPageToken
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 400)
        throw new RequestError(410, 'Invalid Drive cursor.')
      throw e
    }
    throw new RequestError(410, 'Drive changes exceeded the page limit. Start a fresh scan.')
  }
  async upload(
    parent: string,
    name: string,
    data: Blob,
    old: CloudItem | undefined,
    beforeCommit: () => Promise<void>,
  ) {
    const path = old ? '/' + cloudId(old.id) : ''
    const url =
      'https://www.googleapis.com/upload/drive/v3/files' +
      path +
      '?' +
      new URLSearchParams({ uploadType: data.size ? 'resumable' : 'multipart', fields })
    const mime = mediaType(name)
    const metadata = JSON.stringify(old ? { name } : { name, parents: [parent], mimeType: mime })
    const method = old ? 'PATCH' : 'POST'
    // A zero-length file has no valid inclusive byte range. Send an explicit
    // empty media part, including when replacing a previously nonempty note.
    if (!data.size) {
      const boundary = id()
      await beforeCommit()
      const r = await checked(
        await this.send(url, {
          method,
          headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
          body: new Blob([
            '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
            metadata,
            '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '\r\n\r\n',
            '\r\n--' + boundary + '--\r\n',
          ]),
        }),
      )
      return item((await r.json()) as File)
    }
    const init = await checked(
      await this.send(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': mime,
          'X-Upload-Content-Length': String(data.size),
        },
        body: metadata,
      }),
    )
    await init.body?.cancel()
    const location = new URL(init.headers.get('Location') ?? '')
    if (
      location.origin !== 'https://www.googleapis.com' ||
      !location.pathname.startsWith('/upload/drive/v3/') ||
      location.username ||
      location.password ||
      location.hash
    )
      throw new RequestError(502, 'Unexpected Drive upload host. Reconnect Google Drive.')
    const chunk = 8 * 1024 * 1024
    let offset = 0
    for (let part = 0; offset < data.size && part < 32; part++) {
      const to = Math.min(offset + chunk, data.size)
      if (to === data.size) await beforeCommit()
      let r: Response
      try {
        r = await this.send(location.href, {
          method: 'PUT',
          body: data.slice(offset, to, mime),
          headers: {
            'Content-Type': mime,
            'Content-Range': `bytes ${offset}-${to - 1}/${data.size}`,
          },
        })
      } catch (error) {
        if (!(
          error instanceof TypeError ||
          (error instanceof DOMException && error.name === 'TimeoutError')
        ))
          throw error
        // Probe the existing session after a lost reply. This request sends
        // no file data and cannot accidentally start a second upload.
        r = await this.send(location.href, {
          method: 'PUT',
          headers: { 'Content-Range': 'bytes */' + data.size },
          body: new Blob(),
        })
      }
      if (r.status === 308) {
        await r.body?.cancel()
        const range = /^bytes=0-(\d+)$/i.exec(r.headers.get('Range') ?? '')
        const next = range ? Number(range[1]) + 1 : 0
        if (!Number.isSafeInteger(next) || next <= offset || next > to)
          throw new RequestError(409, 'Drive upload was interrupted. Retry from the working copy.')
        offset = next
      } else {
        if (r.status === 404) {
          await r.body?.cancel()
          throw new RequestError(409, 'The Drive upload expired. Retry from the working copy.')
        }
        await checked(r)
        if (to !== data.size || (r.status !== 200 && r.status !== 201))
          throw new RequestError(409, 'Drive did not confirm all file bytes.')
        return item((await r.json()) as File)
      }
    }
    throw new RequestError(409, 'Upload did not complete. Retry from your local copy.')
  }
  async download(m: CloudItem) {
    const response = await this.send(root + '/files/' + cloudId(m.id) + '?alt=media', { method: 'GET' })
    return readFile(response, m.size, m.hash)
  }
  async relocate(m: CloudItem, parent: string, name: string) {
    const q: Record<string, string> =
      parent === m.parent ? { fields } : { fields, addParents: parent, removeParents: m.parent }
    return item(await this.call<File>('/files/' + cloudId(m.id), q, 'PATCH', { name }))
  }
  async discard(m: CloudItem) {
    const result = await this.call<File>('/files/' + cloudId(m.id), { fields: 'id,trashed' }, 'PATCH', {
      trashed: true,
    })
    if (result.id !== m.id || result.trashed !== true)
      throw new RequestError(409, 'Drive trash could not be verified.')
  }
}
