import { checked, cloudId, type Send } from './cloud.ts'
import { TreeAccount, type CloudItem } from './tree.ts'
import { cloudCapabilities } from './index.ts'
import type { Capabilities } from './index.ts'
import { RequestError } from './http.ts'
import { checkRevision } from './cloud.ts'
const api = 'https://graph.microsoft.com/v1.0/me/drive'
interface DriveItem {
  id: string
  name: string
  folder?: unknown
  file?: { hashes?: { sha256Hash?: string } }
  remoteItem?: unknown
  parentReference?: { id: string }
  eTag: string
  size: number
  lastModifiedDateTime: string
}
function asItem(f: DriveItem): CloudItem {
  if (!f.id || !f.parentReference?.id || !f.eTag || f.remoteItem || (!f.file && !f.folder))
    throw Error('Graph returned an unsupported or incomplete file.')
  const hash = f.file?.hashes?.sha256Hash
  return {
    id: f.id,
    name: f.name,
    folder: !!f.folder,
    parent: f.parentReference.id,
    rev: f.eTag,
    modified: Date.parse(f.lastModifiedDateTime),
    size: f.size,
    hash: hash && /^[a-f\d]{64}$/i.test(hash) ? hash.toLowerCase() : undefined,
  }
}
const metadata = (m: CloudItem) => ({ ...m, path: m.name })
export async function signedTransfer(url: string, init: RequestInit) {
  const u = new URL(url)
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    !['.1drv.com', '.sharepoint.com', '.onedrive.com', '.storage.live.com', '.onedrive.live.com'].some(
      (d) => u.hostname.endsWith(d),
    )
  )
    throw Error('Unexpected file transfer host. Reconnect OneDrive.')
  return checked(
    await fetch(u, {
      ...init,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(100000),
    }),
  )
}
export class OneDriveAccount extends TreeAccount {
  readonly kind = 'onedrive' as const
  readonly capabilities: Capabilities = { ...cloudCapabilities.onedrive }
  owner: string
  send: Send
  transfer: Send
  constructor(send: Send, owner: string, transfer: Send = signedTransfer) {
    super()
    this.send = send
    this.owner = owner
    this.transfer = transfer
  }
  private async call<T>(path: string, method = 'GET', body?: unknown, rev?: string): Promise<T> {
    const url = path.startsWith('https:') ? path : api + path
    if (!url.startsWith('https://graph.microsoft.com/v1.0/'))
      throw Error('Unexpected Graph paging endpoint.')
    const r = await checked(
      await this.send(url, {
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(rev ? { 'If-Match': rev } : {}),
        },
      }),
    )
    return r.status === 204 ? (undefined as T) : ((await r.json()) as T)
  }
  private path(id: string) {
    return '/items/' + cloudId(id)
  }
  async home() {
    const root = await this.call<DriveItem>('/special/approot')
    if (!root.id || !root.folder) throw Error('App folder is unavailable on this Microsoft account.')
    return root.id
  }
  async health() {
    return { account: this.owner, capabilities: this.capabilities }
  }
  async get(id: string) {
    return asItem(await this.call<DriveItem>(this.path(id)))
  }
  async mkdir(parent: string, name: string) {
    return asItem(
      await this.call<DriveItem>(this.path(parent) + '/children', 'POST', {
        name,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'fail',
      }),
    )
  }
  private async pages(url: string, delta: boolean) {
    let next = url,
      changed = false
    const files: CloudItem[] = [],
      seen = new Set<string>()
    for (let n = 0; n < 1000; n++) {
      if (seen.has(next)) throw Error('Graph pagination did not advance.')
      seen.add(next)
      const page = await this.call<{
        value: DriveItem[]
        '@odata.nextLink'?: string
        '@odata.deltaLink'?: string
      }>(next)
      if (!Array.isArray(page.value)) throw Error('Incomplete Microsoft Graph response.')
      changed ||= !!page.value.length
      if (!delta) files.push(...page.value.map(asItem))
      if (!page['@odata.nextLink']) return { files, cursor: page['@odata.deltaLink'], changed }
      next = page['@odata.nextLink']
    }
    throw Error('Graph listing exceeded the page limit.')
  }
  async children(parent: string) {
    return (await this.pages(this.path(parent) + '/children?$top=200', false)).files
  }
  async probe(root: string, cursor?: string) {
    if (cursor === 'scan') return { unchanged: false, cursor }
    if (cursor && !cursor.startsWith('https://graph.microsoft.com/v1.0/'))
      throw new RequestError(410, 'Invalid delta cursor.')
    try {
      const result = await this.pages(cursor ?? this.path(root) + '/delta?token=latest', true)
      if (result.cursor) {
        this.capabilities.changes = 'cursor'
        return { cursor: result.cursor, unchanged: !!cursor && !result.changed }
      }
    } catch (e) {
      if (!(e instanceof RequestError && [400, 403, 404, 405, 501].includes(e.status))) throw e
    }
    // AppFolder grants are not universally accepted by delta. The directory
    // scan must itself succeed with the same least-privilege token.
    return { unchanged: false, cursor: 'scan' }
  }
  async download(m: CloudItem) {
    const r = await this.send(api + this.path(m.id) + '/content', {
      method: 'GET',
      headers: { 'If-Match': m.rev },
    })
    if (r.status === 302) {
      const location = r.headers.get('Location')
      if (!location) throw Error('Missing OneDrive download URL.')
      return (await this.transfer(location, { method: 'GET' })).blob()
    }
    return (await checked(r)).blob()
  }
  async upload(parent: string, name: string, data: Blob, old?: CloudItem) {
    const path = old ? this.path(old.id) : this.path(parent) + ':/' + encodeURIComponent(name) + ':'
    if (data.size === 0) {
      const r = await checked(
        await this.send(
          api + path + '/content?%40microsoft.graph.conflictBehavior=' + (old ? 'replace' : 'fail'),
          {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/octet-stream',
              ...(old ? { 'If-Match': old.rev } : { 'If-None-Match': '*' }),
            },
            body: data,
          },
        ),
      )
      return asItem((await r.json()) as DriveItem)
    }
    const u = await this.call<{ uploadUrl: string }>(
      path + '/createUploadSession',
      'POST',
      { item: { name, '@microsoft.graph.conflictBehavior': old ? 'replace' : 'fail' } },
      old?.rev,
    )
    const chunk = 10 * 1024 * 1024
    for (let off = 0; off < data.size; off += chunk) {
      if (old && off + chunk >= data.size)
        checkRevision(metadata(await this.get(old.id)), metadata(old))
      const to = Math.min(off + chunk, data.size)
      const r = await this.transfer(u.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${off}-${to - 1}/${data.size}` },
        body: data.slice(off, to),
      })
      if (r.status === 200 || r.status === 201) return asItem((await r.json()) as DriveItem)
      const received = (await r.json()) as { nextExpectedRanges?: string[] }
      if (r.status !== 202 || received.nextExpectedRanges?.[0]?.split('-')[0] !== String(to))
        throw new RequestError(409, 'OneDrive upload interrupted.')
    }
    throw new RequestError(409, 'OneDrive did not confirm the upload.')
  }
  async relocate(m: CloudItem, parent: string, name: string) {
    return asItem(
      await this.call<DriveItem>(
        this.path(m.id),
        'PATCH',
        { name, ...(parent !== m.parent ? { parentReference: { id: parent } } : {}) },
        m.rev,
      ),
    )
  }
  async discard(m: CloudItem) {
    await this.call(this.path(m.id), 'DELETE', undefined, m.rev)
  }
}
