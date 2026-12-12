import type { Library, DirectoryFile } from '../storage/db.ts'
import { checkTree, fold, join, leaf, pathOf } from '../security/paths.ts'
import { id, sha } from '../core/bytes.ts'
import type { RemoteFile, Connection } from '../types/index.ts'
import type { Provider, Capabilities, Listing, TransferControl, ScanOptions } from './index.ts'
import { RequestError } from './http.ts'

type Handle = FileSystemDirectoryHandle
type Access = { mode: 'readwrite' }
type LocalDirectory = Handle & {
  queryPermission: (access: Access) => Promise<PermissionState>
  requestPermission: (access: Access) => Promise<PermissionState>
  values: () => AsyncIterableIterator<FileSystemHandle>
}
type Picker = Window & { showDirectoryPicker?: (options: Access & { id: string }) => Promise<Handle> }

export const directoryCapabilities: Capabilities = {
  conditional: 'preflight',
  move: 'preflight',
  changes: 'scan',
  recoverable: true,
  history: false,
  quota: false,
  batch: false,
}
export const supportsFolders = () =>
  typeof window !== 'undefined' && typeof (window as Picker).showDirectoryPicker === 'function'
export async function chooseFolder() {
  if (!supportsFolders())
    throw Error('This browser cannot open folders in place. Import a folder copy or use ZIP.')
  return (window as Picker).showDirectoryPicker!({ mode: 'readwrite', id: 'folio-vault' })
}
const mode: Access = { mode: 'readwrite' }
async function authorise(handle: Handle, interactive = false) {
  const root = handle as LocalDirectory
  const state = interactive ? await root.requestPermission(mode) : await root.queryPermission(mode)
  if (state !== 'granted')
    throw new RequestError(
      403,
      'Grant access to the original folder in Sync activity. The working copy is safe.',
    )
  return root
}
const absent = (err: unknown) => err instanceof DOMException && err.name === 'NotFoundError'
const supported = (s: string) =>
  !/^(?:\.git|\.obsidian|\.vault|\.trash|\.DS_Store|node_modules|\.folio-.+\.tmp)$/i.test(s)
const sizeLimit = 96 * 1024 * 1024
async function inspect(handle: FileSystemFileHandle) {
  const file = await handle.getFile()
  if (file.size > sizeLimit)
    throw Error(
      'This folder includes a file over 96 MiB. Choose a smaller working folder or import files separately.',
    )
  return file
}
export async function scanFolder(root: Handle, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const entries: { path: string; handle: FileSystemFileHandle; file: File }[] = [],
    dirs: string[] = [],
    skipped: string[] = []
  const walk = async (dir: Handle, base: string) => {
    for await (const item of (dir as LocalDirectory).values()) {
      signal?.throwIfAborted()
      if (!supported(item.name)) {
        skipped.push(join(base, item.name))
        continue
      }
      const path = join(base, item.name)
      if (pathOf(path) !== path)
        throw Error('Normalise Unicode file names before opening this folder in place.')
      if (entries.length + dirs.length >= 60000)
        throw Error('Use a folder with fewer than 60,000 entries.')
      if (item.kind === 'directory') {
        dirs.push(path)
        await walk(item as Handle, path)
      } else {
        const file = item as FileSystemFileHandle
        entries.push({ path, handle: file, file: await inspect(file) })
      }
    }
  }
  await walk(await authorise(root), '')
  checkTree([
    ...entries.map((e) => ({ path: e.path, kind: 'file' })),
    ...dirs.map((path) => ({ path, kind: 'folder' })),
  ])
  return { entries, dirs, skipped }
}
export async function bindFolder(db: Library, name: string, root: Handle) {
  const work = async () => {
    for (const saved of await db.directories.toArray()) {
      if (await saved.handle.isSameEntry(root)) return db.vault(saved.vault)
      if ((await saved.handle.resolve(root)) || (await root.resolve(saved.handle)))
        throw Error('Choose a folder separate from each existing vault.')
    }
    await authorise(root)
    return db.bindDirectory(name, root)
  }
  if (globalThis.navigator?.locks) return navigator.locks.request('folio-bind-folder:' + db.name, work)
  return work()
}
async function directory(root: Handle, path: string, create: boolean) {
  const parts = pathOf(path).split('/'),
    name = parts.pop()!
  let parent = root
  for (const part of parts) parent = await parent.getDirectoryHandle(part, { create })
  return { parent, name }
}
async function resolve(root: Handle, path: string) {
  const { parent, name } = await directory(root, path, false)
  return parent.getFileHandle(name)
}
async function exists(dir: Handle, name: string) {
  try {
    return await dir.getFileHandle(name)
  } catch (e) {
    if (absent(e)) return
    throw e
  }
}
async function describe(
  root: string,
  path: string,
  handle: FileSystemFileHandle,
  key = id(),
  file?: File,
): Promise<DirectoryFile> {
  const data = file ?? (await inspect(handle)),
    hash = await sha(data)
  return {
    root,
    id: key,
    handle,
    path,
    size: data.size,
    modified: data.lastModified,
    hash,
    rev: await sha(JSON.stringify([key, path, hash])),
  }
}
function meta({ id, path, rev, size, modified, hash }: DirectoryFile): RemoteFile {
  return { id, path, rev, size, modified, hash }
}
async function durable(handle: FileSystemFileHandle, data: Blob, prior?: string) {
  if (data.size > sizeLimit)
    throw new RequestError(413, 'Attachment exceeds the folder transfer limit.')
  const options = { keepExistingData: false, mode: 'exclusive' as const }
  const stream = await handle.createWritable(options)
  try {
    const current = await inspect(handle)
    if (prior ? (await sha(current)) !== prior : current.size !== 0)
      throw new RequestError(412, 'The file changed outside Notive. Changes remain queued.')
    await stream.write(data)
    // The browser swaps a temporary file at close. Other programs are outside this lock.
    const now = await inspect(handle)
    if (prior ? (await sha(now)) !== prior : now.size !== 0)
      throw new RequestError(412, 'The folder changed while writing. Sync again.')
    await stream.close()
  } catch (e) {
    await stream.abort().catch(() => {})
    throw e
  }
  if ((await sha(await inspect(handle))) !== (await sha(data)))
    throw Error('Folder write verification failed. Check the recovery copy.')
}
async function reserve(root: Handle, path: string) {
  const { parent, name } = await directory(root, path, true)
  if (await exists(parent, name))
    throw new RequestError(409, 'A file already exists at the destination.')
  return parent.getFileHandle(name, { create: true })
}
async function preserve(root: Handle, file: File, expected: string) {
  const settings = await root.getDirectoryHandle('.vault', { create: true })
  const backups = await settings.getDirectoryHandle('recovery', { create: true })
  const folder = await backups.getDirectoryHandle(Date.now() + '-' + id(), { create: true })
  const target = await folder.getFileHandle(leaf(file.name), { create: true })
  const copy = new Blob([await file.arrayBuffer()])
  if ((await sha(copy)) !== expected) throw new RequestError(412, 'The file changed before backup.')
  await durable(target, copy)
}

export class DirectoryProvider implements Provider {
  readonly capabilities = directoryCapabilities
  private db: Library
  private key: string
  private checked = 0
  private recheck = new Set<string>()
  constructor(db: Library, key: string) {
    this.db = db
    this.key = key
  }
  matches(c: Connection) {
    return c.provider === 'directory' && c.root === this.key
  }
  private async root(interactive = false) {
    const record = await this.db.directories.get(this.key)
    if (!record)
      throw new RequestError(
        403,
        'This folder has been disconnected. Open the original folder to reconnect.',
      )
    return authorise(record.handle, interactive)
  }
  async allow() {
    await this.root(true)
  }
  async health() {
    return { account: (await this.root()).name, capabilities: this.capabilities }
  }
  async list(_cursor?: string, options: ScanOptions = {}): Promise<Listing> {
    const root = await this.root(),
      { entries, dirs } = await scanFolder(root, options.signal)
    const records = await this.db.directoryFiles.where('root').equals(this.key).toArray()
    const byPath = new Map(records.map((r) => [r.path, r]))
    const found = new Set(entries.map((e) => e.path))
    const renamed = new Map<string, DirectoryFile>()
    for (const item of records)
      if (item.handle && !found.has(item.path)) {
        const parts = await root.resolve(item.handle).catch((e) => {
          if (!absent(e)) throw e
          return null
        })
        if (parts?.length && found.has(parts.join('/'))) renamed.set(parts.join('/'), item)
      }
    // Some external tools preserve file size and modification time. Manual
    // sync and previews verify every byte. Background passes rotate a bounded
    // sample of otherwise unchanged files to limit battery and disk use.
    const audit = new Set<string>()
    if (!options.verifyContents && entries.length) {
      let bytes = 0
      for (let i = 0; i < Math.min(entries.length, 32); i++) {
        const item = entries[(this.checked + i) % entries.length]
        if (i && bytes + item.file.size > 4 * 1024 * 1024) break
        audit.add(item.path)
        bytes += item.file.size
      }
    }
    const files: RemoteFile[] = [],
      changed: DirectoryFile[] = []
    for (const entry of entries) {
      options.signal?.throwIfAborted()
      const prior = byPath.get(entry.path) ?? renamed.get(entry.path)
      const stable =
        prior &&
        prior.path === entry.path &&
        prior.modified === entry.file.lastModified &&
        prior.size === entry.file.size &&
        (await prior.handle?.isSameEntry(entry.handle))
      const verify =
        options.verifyContents || audit.has(entry.path) || !!(prior && this.recheck.has(prior.id))
      const item =
        stable && !verify
          ? prior
          : await describe(this.key, entry.path, entry.handle, prior?.id, entry.file)
      if (!stable || prior?.rev !== item.rev) changed.push(item)
      files.push(meta(item))
    }
    options.signal?.throwIfAborted()
    if (changed.length) await this.db.directoryFiles.bulkPut(changed)
    this.checked = entries.length ? (this.checked + audit.size) % entries.length : 0
    this.recheck.clear()
    return { files, folders: dirs, removed: [], complete: true }
  }
  private async validate(root: Handle, file: RemoteFile) {
    const index = await this.db.directoryFiles.get(file.id)
    if (!index || index.root !== this.key || index.path !== file.path || index.rev !== file.rev)
      throw new RequestError(412, 'Folder index changed. Run sync again.')
    const handle = await resolve(root, file.path)
    const data = await inspect(handle)
    if ((await sha(data)) !== index.hash) {
      this.recheck.add(file.id)
      throw new RequestError(412, 'File changed in another editor. Run sync again.')
    }
    return { handle, data, index }
  }
  async read(file: RemoteFile, options: TransferControl = {}) {
    const { data } = await this.validate(await this.root(), file)
    options.signal?.throwIfAborted()
    // A File from disk may become unreadable on an external modification.
    const bytes = await data.arrayBuffer()
    options.progress?.(data.size, data.size)
    return new Blob([bytes])
  }
  async folder(path: string) {
    let dir: Handle = await this.root()
    for (const part of pathOf(path).split('/'))
      dir = await dir.getDirectoryHandle(part, { create: true })
  }
  async write(
    path: string,
    data: Blob,
    expected?: RemoteFile,
    _operation?: string,
    options: TransferControl = {},
  ) {
    const root = await this.root()
    if (expected && path !== expected.path)
      throw new RequestError(409, 'Use a separate move operation.')
    const old = expected ? await this.validate(root, expected) : undefined
    if (old) await preserve(root, old.data, old.index.hash)
    await options.beforeSend?.()
    options.signal?.throwIfAborted()
    const handle = old?.handle ?? (await reserve(root, path))
    await durable(handle, data, old?.index.hash)
    const result = await describe(this.key, path, handle, expected?.id)
    await this.db.directoryFiles.put(result)
    return meta(result)
  }
  private async remove(root: Handle, file: RemoteFile) {
    const { parent, name } = await directory(root, file.path, false)
    await this.validate(root, file)
    await parent.removeEntry(name)
    if (await exists(parent, name))
      throw new RequestError(409, 'The original path is still occupied. Check both copies.')
  }
  async move(file: RemoteFile, path: string) {
    if (fold(path) === fold(file.path) && path !== file.path)
      throw new RequestError(409, 'Use a temporary name first for a case-only rename on disk.')
    const root = await this.root(),
      { data, index } = await this.validate(root, file)
    if (path === file.path) return file
    const content = new Blob([await data.arrayBuffer()])
    if ((await sha(content)) !== index.hash) throw new RequestError(412, 'File changed before copying.')
    const target = await reserve(root, path)
    await durable(target, content)
    await this.remove(root, file)
    const result = await describe(this.key, path, target, file.id)
    await this.db.directoryFiles.put(result)
    return meta(result)
  }
  async trash(file: RemoteFile) {
    const root = await this.root(),
      { data, index } = await this.validate(root, file)
    await preserve(root, data, index.hash)
    await this.remove(root, file)
    await this.db.directoryFiles.delete(file.id)
  }
}
