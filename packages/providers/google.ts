import { checked, cloudId, type Send } from './cloud.ts'
import { TreeAccount, type CloudItem } from './tree.ts'
import { cloudCapabilities } from './index.ts'
import type { Capabilities } from './index.ts'
import { mediaType } from '../core/bytes.ts'
import { RequestError } from './http.ts'

const root = 'https://www.googleapis.com/drive/v3'
const folderMime = 'application/vnd.google-apps.folder'
const fields = 'id,name,mimeType,parents,version,modifiedTime,size,sha256Checksum,trashed'
interface File {
  id: string
  name: string
  mimeType: string
  parents?: string[]
  version: string
  modifiedTime: string
  size?: string
  sha256Checksum?: string
  trashed?: boolean
}
function item(f: File): CloudItem {
  if (f.trashed || (f.mimeType.startsWith('application/vnd.google-apps.') && f.mimeType !== folderMime))
    throw Error('A Google-native document or shortcut requires explicit export before import.')
  if (!f.id || !f.version || !f.parents?.[0]) throw Error('Drive omitted required metadata.')
  return {
    id: f.id,
    name: f.name,
    folder: f.mimeType === folderMime,
    parent: f.parents[0],
    rev: String(f.version),
    size: Number(f.size ?? 0),
    modified: Date.parse(f.modifiedTime),
    hash: f.sha256Checksum,
  }
}
export class GoogleAccount extends TreeAccount {
  readonly kind = 'google' as const
  readonly capabilities: Capabilities = { ...cloudCapabilities.google }
  send: Send
  owner: string
  appName: string
  constructor(send: Send, owner: string, appName = 'Folio') {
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
      if (page.incompleteSearch || !Array.isArray(page.files))
        throw Error('Google Drive returned an incomplete search.')
      files.push(...page.files.map(item))
      if (!page.nextPageToken) return files
      if (seen.has(page.nextPageToken)) throw Error('Repeated page token.')
      seen.add(page.nextPageToken)
      pageToken = page.nextPageToken
    }
    throw Error('Drive scan exceeded the page limit.')
  }
  async home() {
    const matches = await this.find(
      `mimeType='${folderMime}' and appProperties has { key='folioHome' and value='v1' }`,
    )
    if (matches.length > 1)
      throw Error('More than one Drive app folder. Review the account before connecting.')
    return (
      matches[0]?.id ??
      item(
        await this.call<File>('/files', { fields }, 'POST', {
          name: this.appName,
          mimeType: folderMime,
          appProperties: { folioHome: 'v1' },
        }),
      ).id
    )
  }
  async health() {
    const quota = await this.call<{ storageQuota: { limit?: string; usage?: string } }>('/about', {
      fields: 'storageQuota(limit,usage)',
    })
    const { limit, usage } = quota.storageQuota
    return {
      account: this.owner,
      used: usage ? Number(usage) : undefined,
      free: limit && usage ? Math.max(0, Number(limit) - Number(usage)) : undefined,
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
    if (!cursor) {
      const r = await this.call<{ startPageToken: string }>('/changes/startPageToken', {})
      if (!r.startPageToken) throw Error('Missing Drive cursor.')
      return { cursor: r.startPageToken, unchanged: false }
    }
    try {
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
        changed ||= p.changes.length > 0
        if (!p.nextPageToken && p.newStartPageToken)
          return { cursor: p.newStartPageToken, unchanged: !changed }
        if (!p.nextPageToken || p.nextPageToken === pageToken)
          throw Error('Missing or repeated Drive cursor.')
        pageToken = p.nextPageToken
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 400)
        throw new RequestError(410, 'Invalid Drive cursor.')
      throw e
    }
    throw Error('Drive changes exceeded the page limit.')
  }
  async upload(parent: string, name: string, data: Blob, old?: CloudItem) {
    const path = old ? '/' + cloudId(old.id) : ''
    const url =
      'https://www.googleapis.com/upload/drive/v3/files' +
      path +
      '?' +
      new URLSearchParams({ uploadType: 'resumable', fields })
    const mime = mediaType(name)
    const init = await checked(
      await this.send(url, {
        method: old ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': mime,
          'X-Upload-Content-Length': String(data.size),
        },
        body: JSON.stringify(old ? { name } : { name, parents: [parent], mimeType: mime }),
      }),
    )
    const location = new URL(init.headers.get('Location') ?? '')
    if (
      location.origin !== 'https://www.googleapis.com' ||
      !location.pathname.startsWith('/upload/drive/')
    )
      throw Error('Unexpected Drive upload host.')
    const chunk = 8 * 1024 * 1024
    for (let offset = 0; offset < data.size || offset === 0; offset += chunk) {
      const to = Math.min(offset + chunk, data.size)
      const r = await this.send(location.href, {
        method: 'PUT',
        body: data.slice(offset, to, mime),
        headers: {
          'Content-Type': mime,
          ...(data.size ? { 'Content-Range': `bytes ${offset}-${to - 1}/${data.size}` } : {}),
        },
      })
      if (r.status === 308) {
        if (r.headers.get('Range') !== 'bytes=0-' + (to - 1))
          throw new RequestError(409, 'Drive upload was interrupted.')
      } else return item((await (await checked(r)).json()) as File)
    }
    throw new RequestError(409, 'Upload did not complete. Retry from your local copy.')
  }
  async download(m: CloudItem) {
    return (
      await checked(await this.send(root + '/files/' + cloudId(m.id) + '?alt=media', { method: 'GET' }))
    ).blob()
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
    if (!result.trashed) throw Error('Drive trash could not be verified.')
  }
}
