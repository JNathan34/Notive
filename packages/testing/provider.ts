import { id, sha } from '../core/bytes.ts'
import type { RemoteFile } from '../types/index.ts'
import { serverCapabilities, type Provider, type Listing } from '../providers/index.ts'
import { RequestError } from '../providers/http.ts'
import { fold } from '../security/paths.ts'

export class MemoryProvider implements Provider {
  capabilities = { ...serverCapabilities }
  objects = new Map<string, { meta: RemoteFile; data: Blob }>()
  removed: string[] = []
  folders = new Set<string>()
  async folder(path: string) {
    this.folders.add(path)
  }
  account = 'owner'
  interrupt?:
    | 'upload'
    | 'response'
    | 'download'
    | 'move'
    | 'trash'
    | 'corrupt'
    | 'incomplete'
    | 'empty'
    | 'auth'
    | 'limit'
    | 'list-timeout'
    | 'cursor'
  writes = 0
  async health() {
    if (this.interrupt === 'auth') throw new RequestError(401, 'Session expired')
    return { account: this.account, capabilities: this.capabilities }
  }
  async list(cursor?: string): Promise<Listing> {
    if (this.interrupt === 'list-timeout') throw new DOMException('Listing timeout', 'TimeoutError')
    if (this.interrupt === 'limit') throw new RequestError(429, 'Slow down', 45000)
    if (cursor && this.interrupt === 'cursor') throw new RequestError(410, 'Cursor expired')
    return {
      folders: [...this.folders],
      files: this.interrupt === 'empty' ? [] : [...this.objects.values()].map((x) => x.meta),
      complete: this.interrupt !== 'incomplete',
      removed: this.removed,
      cursor: 'c1',
    }
  }
  private get(f: RemoteFile) {
    const obj = this.objects.get(f.id)
    if (!obj || obj.meta.rev !== f.rev) throw new RequestError(412, 'Revision mismatch')
    return obj
  }
  async read(f: RemoteFile) {
    if (this.interrupt === 'download') throw new TypeError('Offline')
    const value = this.get(f)
    return this.interrupt === 'corrupt' ? new Blob([new Uint8Array(f.size)]) : value.data
  }
  async write(path: string, blob: Blob, f?: RemoteFile) {
    if (this.interrupt === 'upload') throw new TypeError('Offline')
    if (f) this.get(f)
    if (!f && [...this.objects.values()].some((x) => fold(x.meta.path) === fold(path)))
      throw new RequestError(409, 'Already exists')
    const meta = {
      id: f?.id ?? id(),
      rev: id(),
      modified: Date.now(),
      hash: await sha(blob),
      size: blob.size,
      path,
    }
    this.objects.set(meta.id, { meta, data: blob })
    this.writes++
    if (this.interrupt === 'response') throw new TypeError('Lost response')
    return meta
  }
  async move(f: RemoteFile, path: string) {
    const current = this.get(f)
    const meta = await this.write(path, current.data, f)
    if (this.interrupt === 'move') throw new TypeError('Interrupted after move')
    return meta
  }
  async trash(f: RemoteFile) {
    this.get(f)
    this.objects.delete(f.id)
    this.removed.push(f.id)
    if (this.interrupt === 'trash') throw new TypeError('Interrupted after trash')
  }
}
