import type { Library, DirectoryFile } from '../storage/db.ts'
import type { Provider, Listing, TransferControl } from './index.ts'
import type { RemoteFile, Vault, Connection } from '../types/index.ts'
import { directoryCapabilities } from './directory.ts'
import { RequestError } from './http.ts'
import { checkTree, fold, pathOf } from '../security/paths.ts'
import { id, sha } from '../core/bytes.ts'

type Body = Record<string, unknown> | Uint8Array
export type Invoke = <T>(
  name: string,
  body?: Body,
  options?: { headers: Record<string, string> },
) => Promise<T>
type Host = Window & { __TAURI__?: { core?: { invoke?: Invoke } } }
const bridge = () =>
  typeof window === 'undefined' ? undefined : (window as Host).__TAURI__?.core?.invoke
export const onDesktop = () => !!bridge()
export const isNativeRoot = (key: string) => /^native:[a-f0-9]{64}$/.test(key)

interface Selection {
  id: string
  name: string
  parents: string[]
}
interface Item {
  path: string
  size: number
  modified: number
  hash: string
}
interface Scan {
  files: Item[]
  folders: string[]
  skipped: number
}
export interface NativeChoice extends Selection {
  count: number
  skipped: number
}

async function send<T>(
  invoke: Invoke | undefined,
  name: string,
  body?: Body,
  headers?: Record<string, string>,
) {
  if (!invoke) throw new RequestError(403, 'Reopen this vault in the desktop app to use its folder.')
  try {
    return await invoke<T>(name, body, headers ? { headers } : undefined)
  } catch (error) {
    const label = typeof error === 'string' ? error : 'Could not reach the selected folder.'
    if (label.startsWith('Choose the original') || label.startsWith('Access denied'))
      throw new RequestError(403, label)
    if (label.includes('disk is full')) throw new RequestError(507, label)
    if (label.includes('changed this file')) throw new RequestError(412, label)
    throw Error(label)
  }
}
export function releaseNative(root: string, invoke = bridge()) {
  return send<void>(invoke, 'forget_folder', { root })
}
async function inspect(root: string, invoke = bridge()) {
  const scan = await send<Scan>(invoke, 'scan_folder', { root })
  checkTree([
    ...scan.files.map((f) => ({ path: f.path, kind: 'file' })),
    ...scan.folders.map((path) => ({ path, kind: 'folder' })),
  ])
  return scan
}
export async function chooseNative(db: Library, invoke = bridge()): Promise<NativeChoice> {
  const picked = await send<Selection | null>(invoke, 'pick_folder', { requested: null })
  if (!picked) throw new DOMException('Cancelled', 'AbortError')
  try {
    const { files, skipped } = await inspect(picked.id, invoke)
    return { ...picked, count: files.length, skipped }
  } catch (e) {
    await discardNative(db, picked.id, invoke)
    throw e
  }
}
export async function discardNative(db: Library, root: string, invoke = bridge()) {
  if (
    !(await db.vaults.toArray()).some(
      (v) => v.connection?.provider === 'directory' && v.connection.root === root,
    )
  )
    await releaseNative(root, invoke)
}
export async function bindNative(db: Library, name: string, choice: NativeChoice): Promise<Vault> {
  if (!isNativeRoot(choice.id)) throw Error('Choose a folder using the desktop picker.')
  return db.transaction('rw', db.tables, async () => {
    for (const vault of await db.vaults.toArray()) {
      const c = vault.connection
      if (c?.provider !== 'directory') continue
      if (c.root === choice.id) {
        const state = await db.statuses.get(vault.id)
        if (state?.state === 'auth')
          await db.statuses.put({
            ...state,
            state: 'idle',
            paused: false,
            problem: undefined,
            retry: undefined,
          })
        return vault
      }
      if (choice.parents.includes(c.root) || c.nativeParents?.includes(choice.id))
        throw Error('Choose a folder separate from each existing vault.')
    }
    return db.createVault(name, [], {
      provider: 'directory',
      root: choice.id,
      account: choice.name,
      origin: '',
      nativeParents: choice.parents,
    })
  })
}
function metadata({ id, path, size, rev, modified, hash }: DirectoryFile): RemoteFile {
  return { id, path, size, rev, modified, hash }
}
function hex(value: string) {
  return Array.from(new TextEncoder().encode(value), (n) => n.toString(16).padStart(2, '0')).join('')
}

export class NativeProvider implements Provider {
  readonly capabilities = directoryCapabilities
  private db: Library
  private root: string
  private account: string
  private invoke: Invoke | undefined
  constructor(db: Library, root: string, account: string, invoke = bridge()) {
    if (!isNativeRoot(root)) throw Error('Invalid desktop folder.')
    this.db = db
    this.root = root
    this.account = account
    this.invoke = invoke
  }
  matches(c: Connection) {
    return c.provider === 'directory' && c.root === this.root && c.account === this.account
  }
  private call<T>(name: string, body: Record<string, unknown> = {}) {
    return send<T>(this.invoke, name, { ...body, root: this.root })
  }
  async allow() {
    const chosen = await send<Selection | null>(this.invoke, 'pick_folder', { requested: this.root })
    if (!chosen || chosen.id !== this.root)
      throw new RequestError(403, 'Select the original folder to continue.')
  }
  async health() {
    await this.call<void>('check_folder')
    return { account: this.account, capabilities: this.capabilities }
  }
  async list(): Promise<Listing> {
    const scan = await inspect(this.root, this.invoke)
    const prior = await this.db.directoryFiles.where('root').equals(this.root).toArray()
    const byPath = new Map(prior.map((f) => [f.path, f]))
    const changed: DirectoryFile[] = []
    const files = scan.files.map((f) => {
      const p = byPath.get(f.path)
      const item = { ...f, id: p?.id ?? id(), rev: f.hash, root: this.root }
      if (!p || p.rev !== f.hash || p.modified !== f.modified) changed.push(item)
      return metadata(item)
    })
    if (changed.length) await this.db.directoryFiles.bulkPut(changed)
    return { complete: true, files, folders: scan.folders, removed: [] }
  }
  private async check(file: RemoteFile) {
    const entry = await this.db.directoryFiles.get(file.id)
    if (
      !entry ||
      entry.root !== this.root ||
      entry.path !== pathOf(file.path) ||
      entry.rev !== file.rev ||
      file.hash !== entry.hash
    )
      throw new RequestError(412, 'The folder index has changed. Preview changes before retrying.')
    return { path: file.path, hash: entry.hash }
  }
  private async record(item: Item, path: string, prior?: RemoteFile, expected?: string) {
    if (item.path !== path || item.hash !== expected)
      throw Error('Desktop write verification failed. Inspect both copies.')
    const record = { ...item, id: prior?.id ?? id(), root: this.root, rev: item.hash }
    await this.db.directoryFiles.put(record)
    return metadata(record)
  }
  async read(file: RemoteFile, options: TransferControl = {}) {
    options.signal?.throwIfAborted()
    const bytes = await this.call<ArrayBuffer>('read_entry', await this.check(file))
    options.signal?.throwIfAborted()
    const data = new Blob([bytes])
    if ((await sha(data)) !== file.hash) throw Error('The file changed during download.')
    options.progress?.(data.size, data.size)
    return data
  }
  async folder(path: string) {
    await this.call<void>('make_folder', { path: pathOf(path) })
  }
  async write(
    path: string,
    data: Blob,
    expected?: RemoteFile,
    _operation?: string,
    options: TransferControl = {},
  ) {
    path = pathOf(path)
    if (expected && path !== expected.path) throw Error('Move the file before editing it.')
    if (data.size > 96 * 1024 * 1024) throw new RequestError(413, 'File exceeds 96 MiB.')
    const prior = expected ? (await this.check(expected)).hash : 'create',
      digest = await sha(data)
    const bytes = new Uint8Array(await data.arrayBuffer())
    await options.beforeSend?.()
    options.signal?.throwIfAborted()
    const result = await send<Item>(this.invoke, 'write_entry', bytes, {
      'x-folio-root': this.root,
      'x-folio-prior': prior,
      'x-folio-sha': digest,
      'x-folio-path': hex(path),
    })
    return this.record(result, path, expected, digest)
  }
  async move(file: RemoteFile, path: string) {
    path = pathOf(path)
    if (fold(file.path) === fold(path)) throw Error('Use a temporary name first for case-only changes.')
    const result = await this.call<Item>('move_entry', { ...(await this.check(file)), target: path })
    return this.record(result, path, file, file.hash)
  }
  async trash(file: RemoteFile) {
    await this.call<void>('trash_entry', await this.check(file))
    await this.db.directoryFiles.delete(file.id)
  }
}
