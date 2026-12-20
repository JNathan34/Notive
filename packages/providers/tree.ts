import { fold, folderOf, join, leaf, pathOf, segment } from '../security/paths.ts'
import type { RemoteFile } from '../types/index.ts'
import { checkRevision, checkSize, cloudId, type CloudAccount, type RemoteRoot } from './cloud.ts'
import type { Capabilities, Health, Provider } from './index.ts'
import { RequestError } from './http.ts'
import { sha } from '../core/bytes.ts'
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
export function cloudItem(item: CloudItem) {
  cloudId(item.id)
  cloudId(item.parent)
  const kind = item.folder ? 'folder' : 'file'
  // A provider may return partial metadata while a move propagates. Report
  // the field, never the private file name, revision or service response.
  if (item.name !== segment(item.name))
    throw new RequestError(
      409,
      'Check the spelling of the cloud ' + kind + ' name. Use normalised file names.',
    )
  if (typeof item.rev !== 'string' || !item.rev || item.rev.length > 1024 || /\p{Cc}/u.test(item.rev))
    throw new RequestError(409, 'The cloud ' + kind + ' revision is invalid. Refresh before syncing.')
  if (!Number.isSafeInteger(item.modified))
    throw new RequestError(
      409,
      'The cloud ' + kind + ' modification time is missing or invalid. Retry the scan.',
    )
  if (!Number.isSafeInteger(item.size) || item.size < 0)
    throw new RequestError(409, 'The cloud ' + kind + ' size is invalid. Check the original and retry.')
  if (item.hash !== undefined && !/^[a-f0-9]{64}$/.test(item.hash))
    throw new RequestError(409, 'The cloud ' + kind + ' checksum is invalid. Retry the scan.')
  return item
}
export abstract class TreeAccount implements CloudAccount {
  abstract readonly kind: 'google' | 'onedrive'
  abstract readonly capabilities: Capabilities
  abstract home(create?: boolean): Promise<string | undefined>
  abstract health(): Promise<Health>
  abstract children(parent: string): Promise<CloudItem[]>
  abstract get(id: string): Promise<CloudItem>
  abstract mkdir(parent: string, name: string): Promise<CloudItem>
  abstract upload(
    parent: string,
    name: string,
    data: Blob,
    old: CloudItem | undefined,
    beforeCommit: () => Promise<void>,
  ): Promise<CloudItem>
  abstract download(item: CloudItem): Promise<Blob>
  abstract relocate(item: CloudItem, parent: string, name: string): Promise<CloudItem>
  abstract discard(item: CloudItem): Promise<void>
  abstract probe(root: string, cursor?: string): Promise<{ cursor?: string; unchanged: boolean }>
  private async directory(parent: string) {
    const children = await this.children(parent)
    const seen = new Set<string>()
    const ids = new Set<string>()
    for (const m of children) {
      if (m.parent !== parent || ids.has(m.id) || m.id === parent)
        throw new RequestError(409, 'Unexpected cloud item identity or location. Retry the scan.')
      ids.add(m.id)
      const key = fold(m.name)
      if (seen.has(key))
        throw new RequestError(400, 'Resolve duplicate names in the cloud folder before syncing.')
      seen.add(key)
    }
    return children
  }
  async roots(): Promise<RemoteRoot[]> {
    const home = await this.home()
    if (!home) return []
    return (await this.directory(home)).filter((f) => f.folder).map(({ name, id }) => ({ id, name }))
  }
  async create(name: string) {
    const dir = segment(name),
      home = await this.home(true)
    if (!home) throw new RequestError(404, 'The application folder is unavailable.')
    if ((await this.directory(home)).some((f) => fold(f.name) === fold(dir)))
      throw new RequestError(409, 'A vault already exists. Select it instead.')
    const item = await this.mkdir(home, dir)
    const current = await this.directory(home)
    if (
      !item.folder ||
      item.parent !== home ||
      item.name !== dir ||
      !current.some((f) => f.folder && f.id === item.id && f.name === dir)
    )
      throw new RequestError(
        409,
        'Vault creation could not be verified. Check for an existing folder before retrying.',
      )
    return { id: item.id, name: item.name }
  }
  async open(root: string): Promise<Provider> {
    cloudId(root)
    const home = await this.home()
    if (!home)
      throw new RequestError(
        404,
        'The original app folder is unavailable. Reconnect the original account.',
      )
    const verifyRoot = async () => {
      const folder = await this.get(root)
      if (!folder.folder || folder.parent !== home || folder.id !== root)
        throw new RequestError(404, 'This vault is no longer in the connected app folder.')
    }
    await verifyRoot()
    const resolveFolder = async (path: string, create: boolean) => {
      let id = root
      if (!path) return id
      for (const name of pathOf(path).split('/')) {
        const next = (await this.directory(id)).find((m) => fold(m.name) === fold(name))
        if (next) {
          if (next.name !== name || !next.folder) throw new RequestError(409, 'Folder path conflict.')
          id = next.id
        } else if (create) {
          const made = await this.mkdir(id, name)
          if (!made.folder || made.parent !== id || made.name !== name)
            throw new RequestError(409, 'The requested folder was not created as expected.')
          id = made.id
        } else throw new RequestError(404, 'The folder was moved.')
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
    const destination = async (p: string, except?: string, create = true) => {
      if (pathOf(p) !== p) throw new RequestError(400, 'Use a normalised cloud path.')
      const parent = await resolveFolder(folderOf(p), create)
      if ((await this.directory(parent)).some((i) => fold(i.name) === fold(leaf(p)) && i.id !== except))
        throw new RequestError(409, 'The destination already exists.')
      return parent
    }
    return {
      capabilities: this.capabilities,
      health: () => this.health(),
      list: async (cursor, options) => {
        options?.signal?.throwIfAborted()
        if (options?.verifyContents) cursor = undefined
        const changes = await this.probe(root, cursor)
        if (changes.unchanged && cursor) {
          await verifyRoot()
          return { files: [], complete: true, removed: [], incremental: true, cursor: changes.cursor }
        }
        const folders: string[] = [],
          files: RemoteFile[] = [],
          seen = new Set([root])
        const scan = async (parent: string, prefix: string) => {
          options?.signal?.throwIfAborted()
          for (const f of await this.directory(parent)) {
            if (seen.has(f.id))
              throw new RequestError(409, 'An item moved during the cloud scan. Retry.')
            if (seen.size > 60000) throw new RequestError(413, 'Split this vault before syncing.')
            seen.add(f.id)
            const path = pathOf(join(prefix, f.name))
            if (f.folder) {
              folders.push(path)
              await scan(f.id, path)
              // A cloud folder keeps its ID across moves, including moves to
              // another vault. Check it after the entire subtree has loaded.
              const after = await this.get(f.id)
              if (
                !after.folder ||
                after.parent !== parent ||
                after.id !== f.id ||
                after.name !== f.name ||
                after.rev !== f.rev
              )
                throw new RequestError(409, 'A folder changed during the scan. Retry the listing.')
            } else files.push(meta(f, path))
          }
        }
        await scan(root, '')
        await verifyRoot()
        options?.signal?.throwIfAborted()
        return { files, folders, complete: true, removed: [], cursor: changes.cursor }
      },
      read: async (f, options) => {
        options?.signal?.throwIfAborted()
        const current = await verify(f)
        checkSize(current.size)
        const body = await this.download(current)
        options?.signal?.throwIfAborted()
        await verify(f)
        await verifyRoot()
        return body
      },
      write: async (path, blob, expected, _operation, options) => {
        options?.signal?.throwIfAborted()
        checkSize(blob.size)
        if (expected && expected.path !== path)
          throw new RequestError(400, 'Use a move operation first.')
        await verifyRoot()
        const prior = expected ? await verify(expected) : undefined
        const parent = await destination(path, expected?.id, !prior)
        const item = await this.upload(parent, leaf(path), blob, prior, async () => {
          await verifyRoot()
          if (expected) {
            if ((await verify(expected)).parent !== parent)
              throw new RequestError(412, 'The destination moved during upload.')
          } else if ((await destination(path, undefined, false)) !== parent) {
            throw new RequestError(412, 'The destination folder changed during upload.')
          }
          await options?.beforeSend?.()
          options?.signal?.throwIfAborted()
        })
        if (
          item.folder ||
          item.size !== blob.size ||
          item.parent !== parent ||
          item.name !== leaf(path) ||
          (prior && item.id !== prior.id) ||
          (item.hash && item.hash !== (await sha(blob)))
        )
          throw new RequestError(409, 'Could not verify the remote destination. Refresh to compare.')
        if (
          !(await this.directory(parent)).some(
            (f) => f.id === item.id && f.name === item.name && f.rev === item.rev,
          )
        )
          throw new RequestError(409, 'The cloud file changed during verification. Refresh to compare.')
        return meta(item, path)
      },
      move: async (f, path) => {
        await verifyRoot()
        await verify(f)
        const parent = await destination(path, f.id)
        if ((await resolveFolder(folderOf(path), false)) !== parent)
          throw new RequestError(412, 'The destination folder moved. Refresh before moving the file.')
        const item = await this.relocate(await verify(f), parent, leaf(path))
        if (item.folder || item.id !== f.id || item.name !== leaf(path) || item.parent !== parent)
          throw new RequestError(409, 'Remote move needs review.')
        if (
          !(await this.directory(parent)).some(
            (m) => m.id === item.id && m.rev === item.rev && m.name === item.name,
          )
        )
          throw new RequestError(409, 'The moved file changed during verification. Refresh to compare.')
        return meta(item, path)
      },
      trash: async (f) => {
        await verifyRoot()
        return this.discard(await verify(f))
      },
      folder: async (path) => {
        await verifyRoot()
        await resolveFolder(path, true)
      },
    }
  }
}
