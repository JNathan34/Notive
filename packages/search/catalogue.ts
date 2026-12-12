import { decode, kindOf } from '../core/bytes.ts'
import { fold } from '../security/paths.ts'
import type { Entry, RemoteFile } from '../types/index.ts'
import type { FileVault } from '../storage/files.ts'
import { RequestError } from '../providers/http.ts'
import { SearchIndex } from './index.ts'

export function describe(vault: string, f: RemoteFile) {
  return {
    vaultId: vault,
    id: f.id,
    path: f.path,
    revision: f.rev,
    modified: f.modified,
    size: f.size,
    source: 'folio://' + vault + '/' + f.id,
  }
}
export async function noteText(service: FileVault, f: RemoteFile) {
  if (kindOf(f.path) !== 'note') throw new RequestError(400, 'Choose a Markdown note.')
  if (f.size > 4 * 1024 * 1024) throw new RequestError(413, 'Use a file download for this large note.')
  const blob = await service.read(f)
  try {
    return decode(new Uint8Array(await blob.arrayBuffer()))
  } catch {
    throw new RequestError(422, 'The note is not valid UTF-8. Download the original bytes.')
  }
}

// Each access boundary gets a separate index. The caller must pre-filter the
// manifest, including sources of backlinks. Never share edges across grants.
export class Catalogue {
  index = new SearchIndex()
  private tail: Promise<void> = Promise.resolve()
  async query<T>(service: FileVault, files: RemoteFile[], read: (index: SearchIndex) => T) {
    const wait = this.tail
    let release!: () => void
    this.tail = new Promise<void>((resolve) => {
      release = resolve
    })
    await wait
    try {
      let total = 0
      const ids = new Set<string>()
      const changed: Entry[] = []
      for (const f of files) {
        ids.add(f.id)
        const kind = kindOf(f.path)
        if (kind === 'note' && (total += f.size) > 64 * 1024 * 1024)
          throw new RequestError(413, 'Narrow the authorised folders. The text index exceeds 64 MiB.')
        const old = this.index.links.entries.get(f.id)
        if (old?.rev === f.rev && old.path === f.path) continue
        const text = kind === 'note' ? await noteText(service, f) : ''
        changed.push({
          ...f,
          text,
          kind,
          vault: service.vault,
          key: fold(f.path),
          created: f.modified,
          edited: f.modified,
        })
      }
      const removed = [...this.index.links.entries.keys()].filter((key) => !ids.has(key))
      try {
        this.index.update(changed, removed)
      } catch (e) {
        this.index = new SearchIndex()
        throw e
      }
      return read(this.index)
    } finally {
      release()
    }
  }
}
export class Catalogues {
  private pool = new Map<string, Catalogue>()
  get(vault: string, identity: string) {
    const key = JSON.stringify([vault, identity])
    const index = this.pool.get(key) ?? new Catalogue()
    this.pool.delete(key)
    this.pool.set(key, index)
    if (this.pool.size > 4) this.pool.delete(this.pool.keys().next().value!)
    return index
  }
  clear() {
    this.pool.clear()
  }
}
