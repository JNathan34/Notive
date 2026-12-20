import { checked, cloudId, readFile, validCursor, type Send } from './cloud.ts'
import { cloudItem, TreeAccount, type CloudItem } from './tree.ts'
import { cloudCapabilities } from './index.ts'
import type { Capabilities } from './index.ts'
import { RequestError } from './http.ts'
import { fileLimit } from './upload.ts'
const api = 'https://graph.microsoft.com/v1.0/me/drive'
interface DriveItem {
  id: string
  name: string
  folder?: unknown
  file?: { hashes?: { quickXorHash?: string } }
  remoteItem?: unknown
  parentReference?: { id: string; driveId?: string }
  deleted?: unknown
  package?: unknown
  eTag: string
  size: number
  lastModifiedDateTime: string
}
type GraphItem = CloudItem & { quickXorHash?: string }
function asItem(f: DriveItem, owner: string): GraphItem {
  if (
    !f.id ||
    !f.parentReference?.id ||
    !f.eTag ||
    f.remoteItem ||
    f.deleted ||
    f.package ||
    !!f.file === !!f.folder ||
    (f.parentReference.driveId !== undefined && f.parentReference.driveId !== owner)
  )
    throw new RequestError(
      400,
      'OneDrive returned an unsupported or incomplete item. Check the original folder.',
    )
  const item = cloudItem({
    id: f.id,
    name: f.name,
    folder: !!f.folder,
    parent: f.parentReference.id,
    rev: f.eTag,
    modified: Date.parse(f.lastModifiedDateTime),
    // A folder's aggregate size can lag moves. Only regular file lengths
    // participate in byte verification, just as they do for Drive folders.
    size: f.folder ? 0 : f.size,
  })
  return { ...item, quickXorHash: f.file?.hashes?.quickXorHash }
}
// Graph documents sha256Hash as unsupported. QuickXorHash checks transport
// errors when provided. The app independently verifies file bytes with SHA-256.
// https://learn.microsoft.com/onedrive/developer/code-snippets/quickxorhash
export async function quickXorHash(data: Blob) {
  const hash = new Uint8Array(20)
  let bit = 0
  const chunk = 1024 * 1024
  for (let off = 0; off < data.size; off += chunk) {
    const bytes = new Uint8Array(await data.slice(off, off + chunk).arrayBuffer())
    for (const byte of bytes) {
      const position = bit >>> 3,
        shift = bit & 7
      hash[position] ^= byte << shift
      hash[(position + 1) % hash.length] ^= byte >>> (8 - shift)
      bit = (bit + 11) % 160
    }
  }
  const view = new DataView(hash.buffer)
  view.setBigUint64(12, view.getBigUint64(12, true) ^ BigInt(data.size), true)
  return btoa(String.fromCharCode(...hash))
}
async function checkBytes(item: GraphItem, data: Blob) {
  if (item.quickXorHash != null && item.quickXorHash !== (await quickXorHash(data)))
    throw new RequestError(502, 'OneDrive checksum mismatch. Verify the original and retry.')
  return item
}
function transferUrl(url: string) {
  const u = new URL(url)
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    u.hash ||
    // Migrated OneDrive Personal accounts use this exact Microsoft origin.
    (u.hostname !== 'my.microsoftpersonalcontent.com' &&
      ![
        '.1drv.com',
        '.sharepoint.com',
        '.onedrive.com',
        '.storage.live.com',
        '.onedrive.live.com',
      ].some((d) => u.hostname.endsWith(d)))
  )
    throw new RequestError(502, 'Unexpected file transfer host. Reconnect OneDrive.')
  return u
}
export async function signedTransfer(url: string, init: RequestInit) {
  const u = transferUrl(url)
  const headers = new Headers(init.headers)
  headers.delete('Authorization')
  headers.delete('Cookie')
  return checked(
    await fetch(u, {
      ...init,
      headers,
      cache: 'no-store',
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
      throw new RequestError(502, 'Unexpected OneDrive paging endpoint.')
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
    if (
      !root.id ||
      !root.folder ||
      root.file ||
      root.remoteItem ||
      root.deleted ||
      root.parentReference?.driveId !== this.owner
    )
      throw new RequestError(
        403,
        'The OneDrive app folder is unavailable. Reconnect the original account.',
      )
    cloudId(root.id)
    return root.id
  }
  async health() {
    return { account: this.owner, capabilities: this.capabilities }
  }
  async get(id: string) {
    return asItem(await this.call<DriveItem>(this.path(id)), this.owner)
  }
  async mkdir(parent: string, name: string) {
    return asItem(
      await this.call<DriveItem>(this.path(parent) + '/children', 'POST', {
        name,
        folder: {},
        '@microsoft.graph.conflictBehavior': 'fail',
      }),
      this.owner,
    )
  }
  // The cursor comes back through the device. A Graph hostname on its own
  // cannot bind an opaque continuation link to this drive and this folder.
  private continuation(url: string, path: string) {
    if (!validCursor(url) || !url.startsWith('https://graph.microsoft.com/v1.0/')) return false
    try {
      const u = new URL(url)
      if (u.hash) return false
      const endpoint = decodeURIComponent(u.pathname)
      const local = decodeURIComponent(path)
      const targets = ['/v1.0/me/drive' + local, '/v1.0/drives/' + this.owner + local]
      const delta = path.endsWith('/delta')
      let token: string | undefined
      if (!targets.includes(endpoint)) {
        // Graph also emits OData function syntax, e.g. /delta(token='...').
        const fn = /\(token=(?:'([^'()/]+)'|([^'()/]+))\)$/.exec(endpoint)
        if (!delta || !fn || !targets.includes(endpoint.slice(0, fn.index))) return false
        token = fn[1] ?? fn[2]
      }
      for (const [key, value] of u.searchParams) {
        if (key === '$top' && /^\d+$/.test(value)) continue
        if (
          token !== undefined ||
          !(/^\$skiptoken$/i.test(key) || (delta && /^(token|\$deltatoken)$/i.test(key)))
        )
          return false
        token = value
      }
      return validCursor(token) && token.trim().toLowerCase() !== 'latest'
    } catch {
      return false
    }
  }
  private async pages(id: string, delta: boolean, cursor?: string) {
    const path = this.path(id) + (delta ? '/delta' : '/children')
    if (cursor !== undefined && !this.continuation(cursor, path))
      throw new RequestError(410, 'Invalid OneDrive cursor. A fresh scan is required.')
    let next = cursor ?? path + (delta ? '?token=latest' : '?$top=200'),
      changed = false
    const files: CloudItem[] = [],
      seen = new Set<string>()
    for (let n = 0; n < 1000; n++) {
      if (seen.has(next))
        throw new RequestError(
          cursor ? 410 : 502,
          'OneDrive pagination did not advance. Retry the scan.',
        )
      seen.add(next)
      const page = await this.call<{
        value: DriveItem[]
        '@odata.nextLink'?: string
        '@odata.deltaLink'?: string
      }>(next)
      if (!Array.isArray(page.value))
        throw new RequestError(502, 'Incomplete OneDrive response. Retry the scan.')
      changed ||= !!page.value.length
      if (!delta) {
        if (files.length + page.value.length > 60000)
          throw new RequestError(413, 'Split this cloud folder before syncing.')
        files.push(...page.value.map((item) => asItem(item, this.owner)))
      }
      const more = page['@odata.nextLink'],
        checkpoint = page['@odata.deltaLink']
      if (more === undefined) {
        // Some Graph accounts only support drive-wide delta. Such a token
        // cannot be used for a vault, so keep doing scoped scans instead.
        const scoped = delta && checkpoint && this.continuation(checkpoint, path)
        if (!delta && checkpoint !== undefined)
          throw new RequestError(502, 'Unexpected change feed in the OneDrive folder listing.')
        return { files, cursor: scoped ? checkpoint : undefined, changed }
      }
      if (checkpoint !== undefined || !this.continuation(more, path))
        throw new RequestError(409, 'OneDrive returned an invalid continuation link.')
      next = more
    }
    throw new RequestError(
      cursor ? 410 : 413,
      'OneDrive listing exceeded the page limit. Check the vault size.',
    )
  }
  async children(parent: string) {
    return (await this.pages(parent, false)).files
  }
  async probe(root: string, cursor?: string) {
    if (cursor === 'scan') return { unchanged: false, cursor }
    try {
      const result = await this.pages(root, true, cursor)
      if (result.cursor) {
        this.capabilities.changes = 'cursor'
        return { cursor: result.cursor, unchanged: !!cursor && !result.changed }
      }
    } catch (e) {
      if (!(e instanceof RequestError && [400, 403, 404, 405, 501].includes(e.status))) throw e
    }
    // AppFolder grants are not universally accepted by delta. The directory
    // scan must itself succeed with the same least-privilege token.
    this.capabilities.changes = 'scan'
    return { unchanged: false, cursor: 'scan' }
  }
  async download(m: GraphItem) {
    let r = await this.send(api + this.path(m.id) + '/content', {
      method: 'GET',
      headers: { 'If-Match': m.rev },
    })
    if (r.status === 302) {
      const location = r.headers.get('Location')
      await r.body?.cancel()
      if (!location) throw new RequestError(502, 'Missing OneDrive download URL.')
      r = await this.transfer(transferUrl(location).href, { method: 'GET' })
    }
    const data = await readFile(r, m.size, m.hash)
    await checkBytes(m, data)
    return data
  }
  async upload(
    parent: string,
    name: string,
    data: Blob,
    old: CloudItem | undefined,
    beforeCommit: () => Promise<void>,
  ) {
    const path = old ? this.path(old.id) : this.path(parent) + ':/' + encodeURIComponent(name) + ':'
    // Graph recommends an upload session above 10 MiB. Send small notes directly
    // with the condition on the actual write, after rechecking the destination.
    const chunk = 32 * 320 * 1024
    const direct = async () => {
      await beforeCommit()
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
      return checkBytes(asItem((await r.json()) as DriveItem, this.owner), data)
    }
    if (data.size <= chunk) return direct()
    const response = await this.send(api + path + '/createUploadSession', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(old ? { 'If-Match': old.rev } : {}),
      },
      body: JSON.stringify({
        item: old
          ? { '@microsoft.graph.conflictBehavior': 'replace' }
          : { name, '@microsoft.graph.conflictBehavior': 'fail' },
      }),
    })
    try {
      await checked(response)
    } catch (error) {
      // Personal app folders can reject session creation with 400. No bytes
      // have been sent. Our file limit is below Graph's 250 MB single PUT cap.
      // A failed fragment or an uncertain commit must never reach this retry.
      if (error instanceof RequestError && error.status === 400 && data.size <= fileLimit)
        return direct()
      throw error
    }
    const u = (await response.json()) as { uploadUrl: string }
    const session = transferUrl(u.uploadUrl).href
    for (let off = 0; off < data.size; off += chunk) {
      const to = Math.min(off + chunk, data.size)
      if (to === data.size) await beforeCommit()
      let r: Response
      let statusCheck = false
      try {
        r = await checked(
          await this.transfer(session, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Range': `bytes ${off}-${to - 1}/${data.size}`,
            },
            body: data.slice(off, to),
          }),
        )
      } catch (error) {
        // Never replay a possibly committed final fragment. Sync reconciles
        // uncertain results against the next complete listing.
        if (error instanceof RequestError && error.status === 404)
          throw new RequestError(409, 'The OneDrive upload expired. Retry from the working copy.')
        if (
          to === data.size ||
          !(
            error instanceof TypeError ||
            (error instanceof DOMException && error.name === 'TimeoutError')
          )
        )
          throw error
        statusCheck = true
        r = await checked(await this.transfer(session, { method: 'GET' }))
      }
      if (!statusCheck && (r.status === 200 || r.status === 201)) {
        if (to !== data.size) throw new RequestError(409, 'OneDrive closed an incomplete upload.')
        return checkBytes(asItem((await r.json()) as DriveItem, this.owner), data)
      }
      const received = (await r.json()) as { nextExpectedRanges?: string[] }
      const ranges = received.nextExpectedRanges
      if (
        r.status !== (statusCheck ? 200 : 202) ||
        !Array.isArray(ranges) ||
        ranges.length !== 1 ||
        ranges[0] !== String(to) + '-'
      )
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
      this.owner,
    )
  }
  async discard(m: CloudItem) {
    await this.call(this.path(m.id), 'DELETE', undefined, m.rev)
  }
}
