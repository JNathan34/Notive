import { fold, folderOf, join, leaf, pathOf, segment } from '../security/paths.ts'
import type { RemoteFile } from '../types/index.ts'
import { checkRevision, type CloudAccount, type RemoteRoot } from './cloud.ts'
import type { Capabilities, Health, Provider } from './index.ts'
import { RequestError } from './http.ts'
export type CloudItem = {
  id: string
  name: string
  folder: boolean
  parent: string
  rev: string
  size: number
  modified: number
  hash?: string
}
export abstract class TreeAccount implements CloudAccount {
  abstract readonly kind: 'google' | 'onedrive'
  abstract readonly capabilities: Capabilities
  abstract home(): Promise<string>
  abstract health(): Promise<Health>
  abstract children(parent: string): Promise<CloudItem[]>
  abstract get(id: string): Promise<CloudItem>
  abstract mkdir(parent: string, name: string): Promise<CloudItem>
  abstract upload(parent: string, name: string, data: Blob, old?: CloudItem): Promise<CloudItem>
  abstract download(item: CloudItem): Promise<Blob>
  abstract relocate(item: CloudItem, parent: string, name: string): Promise<CloudItem>
  abstract discard(item: CloudItem): Promise<void>
  abstract probe(root: string, cursor?: string): Promise<{ cursor?: string; unchanged: boolean }>
  private async directory(parent: string) {
    const children = await this.children(parent)
    const seen = new Set<string>()
    for (const m of children) {
      if (m.parent !== parent || m.name !== segment(m.name))
        throw Error('A cloud item is outside this folder or requires filename normalisation.')
      const key = fold(m.name)
      if (seen.has(key)) throw Error('Duplicate cloud name: ' + m.name + '. Resolve it before syncing.')
      seen.add(key)
    }
    return children
  }
  async roots(): Promise<RemoteRoot[]> {
    return (await this.directory(await this.home()))
      .filter((f) => f.folder)
      .map(({ name, id }) => ({ id, name }))
  }
  async create(name: string) {
    const home = await this.home(),
      dir = segment(name)
    if ((await this.directory(home)).some((f) => fold(f.name) === fold(dir)))
      throw new RequestError(409, 'A vault already exists. Select it instead.')
    const item = await this.mkdir(home, dir)
    const current = await this.directory(home)
    if (!current.some((f) => f.id === item.id && f.name === dir))
      throw Error('Vault creation could not be verified.')
    return { id: item.id, name: item.name }
  }
  async open(root: string): Promise<Provider> {
    const home = await this.home()
    const folder = await this.get(root)
    if (!folder.folder || folder.parent !== home || folder.id !== root)
      throw Error('This vault is no longer in the connected app folder.')
    const resolveFolder = async (path: string, create: boolean) => {
      let id = root
      if (!path) return id
      for (const name of pathOf(path).split('/')) {
        const next = (await this.directory(id)).find((m) => fold(m.name) === fold(name))
        if (next) {
          if (next.name !== name || !next.folder) throw new RequestError(409, 'Folder path conflict.')
          id = next.id
        } else if (create) id = (await this.mkdir(id, name)).id
        else throw new RequestError(404, 'The folder was moved.')
      }
      return id
    }
    const meta = (m: CloudItem, path: string): RemoteFile => ({
      id: m.id,
      path: pathOf(path),
      rev: m.rev,
      hash: m.hash,
      size: m.size,
      modified: m.modified,
    })
    const verify = async (f: RemoteFile) => {
      const parent = await resolveFolder(folderOf(f.path), false)
      const m = await this.get(f.id)
      if (m.folder || m.parent !== parent || m.name !== leaf(f.path))
        throw new RequestError(412, 'Remote path changed.')
      checkRevision(meta(m, f.path), f)
      return m
    }
    const destination = async (p: string, except?: string) => {
      const parent = await resolveFolder(folderOf(pathOf(p)), true)
      if ((await this.directory(parent)).some((i) => fold(i.name) === fold(leaf(p)) && i.id !== except))
        throw new RequestError(409, 'The destination already exists.')
      return parent
    }
    return {
      capabilities: this.capabilities,
      health: () => this.health(),
      list: async (cursor) => {
        const changes = await this.probe(root, cursor)
        if (changes.unchanged && cursor)
          return { files: [], complete: true, removed: [], incremental: true, cursor: changes.cursor }
        const folders: string[] = [],
          files: RemoteFile[] = [],
          pending = [{ id: root, path: '' }],
          seen = new Set<string>()
        while (pending.length) {
          const dir = pending.pop()!
          if (seen.has(dir.id) || seen.size >= 60000) throw Error('Invalid folder hierarchy.')
          seen.add(dir.id)
          for (const f of await this.directory(dir.id)) {
            const path = pathOf(join(dir.path, f.name))
            if (f.folder) {
              folders.push(path)
              pending.push({ id: f.id, path })
            } else files.push(meta(f, path))
          }
        }
        return { files, folders, complete: true, removed: [], cursor: changes.cursor }
      },
      read: async (f) => {
        const body = await this.download(await verify(f))
        await verify(f)
        return body
      },
      write: async (path, blob, expected) => {
        if (expected && expected.path !== path) throw Error('Use a move operation first.')
        const parent = await destination(path, expected?.id)
        const prior = expected ? await verify(expected) : undefined
        const item = await this.upload(parent, leaf(path), blob, prior)
        if (item.parent !== parent || item.name !== leaf(path) || (prior && item.id !== prior.id))
          throw Error('Could not verify the remote destination.')
        await this.directory(parent)
        return meta(item, path)
      },
      move: async (f, path) => {
        const parent = await destination(path, f.id)
        const item = await this.relocate(await verify(f), parent, leaf(path))
        if (item.id !== f.id || item.name !== leaf(path) || item.parent !== parent)
          throw Error('Remote move needs review.')
        return meta(item, path)
      },
      trash: async (f) => this.discard(await verify(f)),
      folder: async (path) => {
        await resolveFolder(path, true)
      },
    }
  }
}
