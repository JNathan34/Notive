import { restorePortable, type Portable } from './portable.ts'
import { Dexie, type Table } from 'dexie'
import type {
  Reference,
  Ancestor,
  Conflict,
  Dirty,
  Entry,
  Seed,
  Snapshot,
  SyncStatus,
  Vault,
  Connection,
} from '../types/index.ts'
import { id, kindOf } from '../core/bytes.ts'
import { LinkIndex, rewrites, repairedText } from '../core/markdown.ts'
import {
  checkTree,
  fold,
  foldersOf,
  inside,
  join,
  leaf,
  notePath,
  pathOf,
  segment,
  stem,
} from '../security/paths.ts'

export interface RevisionWrite {
  entry: Entry
  expected?: string
  data?: Blob
}
export interface Bundle {
  file: Seed
  data?: Blob
}
export interface DirectoryBinding {
  id: string
  vault: string
  handle: FileSystemDirectoryHandle
}
export interface DirectoryFile {
  id: string
  root: string
  path: string
  rev: string
  hash: string
  modified: number
  size: number
  handle?: FileSystemFileHandle
}
interface Changes {
  vault: string
  version: number
  layout: number
  recent: string[][]
}
export interface VaultSnapshot {
  vault: string
  version: number
  layout: number
  files: Entry[]
  positions: Map<string, number>
  recent?: string[][]
}
interface Binary {
  id: string
  vault: string
  data: Blob | ArrayBuffer
  type?: string
}
// Some WebKit configurations cannot persist Blob/File objects in IndexedDB. Materialise
// each immutable payload once, before opening a write transaction where possible.
const buffers = new WeakMap<Blob, ArrayBuffer>()
async function attachmentBytes(data: Blob) {
  const cached = buffers.get(data)
  if (cached) return cached
  const read = data.arrayBuffer()
  // Remote commits can already hold a revision-guarded transaction. Only read local bytes here.
  const buffer = Dexie.currentTransaction ? await Dexie.waitFor(read) : await read
  if (buffer.byteLength !== data.size) throw Error('Attachment read was interrupted. Please retry.')
  buffers.set(data, buffer)
  return buffer
}
async function prepareAttachments(writes: RevisionWrite[]) {
  for (const write of writes) if (write.data) await attachmentBytes(write.data)
}
interface Event {
  id: string
  vault: string
  at: number
  kind: string
  detail: string
}
export class StaleWrite extends Error {
  constructor() {
    super('This file changed in another window or during sync. Your edit needs review.')
  }
}
export function makeEntry(vault: string, seed: Seed): Entry {
  const path = pathOf(seed.path),
    now = Date.now()
  if (seed.kind !== 'folder' && kindOf(path) !== seed.kind)
    throw Error('The extension does not match this type of file.')
  return {
    ...seed,
    path,
    text: seed.text ?? '',
    vault,
    id: seed.id ?? id(),
    key: vault + '/' + fold(path),
    rev: id(),
    created: seed.created ?? now,
    edited: seed.edited ?? now,
  }
}
export const change = (file: Entry, patch: Partial<Entry>, data?: Blob): RevisionWrite => ({
  entry: { ...file, ...patch, id: file.id, vault: file.vault },
  expected: file.rev,
  data,
})
export const created = (vault: string, file: Seed, data?: Blob): RevisionWrite => ({
  entry: makeEntry(vault, file),
  data,
})

export class Library extends Dexie {
  vaults!: Table<Vault, string>
  files!: Table<Entry, string>
  updates!: Table<Changes, string>
  blobs!: Table<Binary, string>
  directories!: Table<DirectoryBinding, string>
  directoryFiles!: Table<DirectoryFile, string>
  history!: Table<Snapshot, string>
  dirty!: Table<Dirty, string>
  bases!: Table<Ancestor, string>
  conflicts!: Table<Conflict, string>
  statuses!: Table<SyncStatus, string>
  events!: Table<Event, string>
  constructor(name = 'folio-v1') {
    super(name)
    this.version(1).stores({
      vaults: 'id,created',
      files: 'id,&key,vault,[vault+edited]',
      blobs: 'id,vault',
      history: 'id,vault,[file+time]',
      dirty: 'id,vault',
      bases: 'id,vault',
      conflicts: 'id,vault',
      statuses: 'vault',
      events: 'id,[vault+at]',
    })
    this.version(2).stores({ directories: 'id,vault', directoryFiles: 'id,root' })
    this.version(3).stores({ updates: 'vault' })
    // No destructive migration. Newer clients understand both binary record encodings.
    this.version(4).stores({})
  }
  private tablesForWrite() {
    return [
      this.directories,
      this.directoryFiles,
      this.updates,
      this.vaults,
      this.files,
      this.blobs,
      this.history,
      this.dirty,
      this.bases,
      this.conflicts,
      this.statuses,
      this.events,
    ]
  }
  async vault(vault: string) {
    const v = await this.vaults.get(vault)
    if (!v)
      throw Error(
        'This vault is missing. Reconnect its primary storage or restore an export into a new vault.',
      )
    if (v.format !== 1) throw Error('Unsupported vault version. Open with a compatible release.')
    return v
  }
  entries(vault: string) {
    return this.files.where('vault').equals(vault).toArray()
  }
  // Only identifiers are retained. A structural change, a large change or a
  // missed range forces an authoritative, transactionally consistent reload.
  async noteChanges(vault: string, ids?: string[]) {
    const prior = await this.updates.get(vault)
    const version = (prior?.version ?? 0) + 1
    const patch = ids?.length && ids.length <= 64
    const recent = patch ? [...(prior?.recent ?? []).slice(-15), ids] : []
    await this.updates.put({ vault, version, layout: patch ? (prior?.layout ?? 0) : version, recent })
  }
  async snapshot(vault: string, previous?: VaultSnapshot): Promise<VaultSnapshot> {
    return this.transaction('r', this.updates, this.files, async () => {
      const change = await this.updates.get(vault)
      const version = change?.version ?? 0,
        layout = change?.layout ?? 0
      if (previous?.vault === vault && previous.layout === layout && change) {
        const delta = version - previous.version
        if (delta === 0) return previous
        if (delta > 0 && delta <= change.recent.length) {
          const ids = [...new Set(change.recent.slice(-delta).flat())]
          const changed = await this.files.bulkGet(ids)
          if (changed.every((e) => e && e.vault === vault && previous.positions.has(e.id))) {
            const files = previous.files.slice()
            for (const f of changed) if (f) files[previous.positions.get(f.id)!] = f
            return { ...previous, version, files, recent: change.recent }
          }
        }
      }
      const files = await this.entries(vault)
      return { vault, version, layout, files, positions: new Map(files.map((f, i) => [f.id, i])) }
    })
  }
  async find(vault: string, path: string) {
    return this.files.get({ key: vault + '/' + fold(pathOf(path)) })
  }
  async blob(vault: string, key: string) {
    const binary = await this.blobs.get(key)
    if (!binary || binary.vault !== vault)
      throw Error('Attachment bytes are unavailable on this device.')
    return binary.data instanceof Blob ? binary.data : new Blob([binary.data], { type: binary.type })
  }
  async saveBinary(vault: string, key: string, blob: Blob) {
    await this.blobs.add({ id: key, vault, data: await attachmentBytes(blob), type: blob.type })
  }
  versions(vault: string, file: string) {
    return this.history
      .where('[file+time]')
      .between([file, 0], [file, Infinity])
      .reverse()
      .filter((h) => h.vault === vault)
      .toArray()
  }
  async createVault(name: string, bundle: Bundle[] = [], connection?: Connection, settings?: Portable) {
    let v: Vault = {
      id: id(),
      name: segment(name.trim()),
      format: 1,
      created: Date.now(),
      colours: {},
      icons: {},
      saved: [],
      recent: [],
      connection,
    }
    checkTree(bundle.map((b) => b.file))
    const writes = bundle.map(({ file, data }) =>
      created(v.id, { ...file, id: id(), blob: undefined }, data),
    )
    await prepareAttachments(writes)
    await this.transaction('rw', this.tablesForWrite(), async () => {
      await this.vaults.add(v)
      const entries = await this.commitBatch(v.id, writes, 'Import', 'initial')
      if (settings) {
        v = restorePortable(v, entries, settings)
        await this.vaults.put(v)
      }
      const saved = await this.files.where('vault').equals(v.id).count()
      if (saved < writes.length) throw Error('Could not verify the new vault.')
    })
    return v
  }
  async configure(
    vault: string,
    patch: Partial<
      Pick<
        Vault,
        | 'colours'
        | 'icons'
        | 'name'
        | 'saved'
        | 'recent'
        | 'graph'
        | 'dailyTemplate'
        | 'weeklyTemplate'
        | 'monthlyTemplate'
        | 'attachmentMode'
      >
    >,
  ) {
    return this.transaction('rw', this.vaults, async () => {
      const before = await this.vault(vault)
      if (patch.name !== undefined) segment(patch.name)
      const next = { ...before, ...patch }
      await this.vaults.put(next)
      return next
    })
  }
  async commit(
    vault: string,
    writes: RevisionWrite[],
    reason: string,
    source: 'local' | 'remote' = 'local',
  ) {
    return this.commitBatch(vault, writes, reason, source)
  }
  private async commitBatch(
    vault: string,
    writes: RevisionWrite[],
    reason: string,
    source: 'local' | 'remote' | 'initial',
  ) {
    await prepareAttachments(writes)
    return this.transaction('rw', this.tablesForWrite(), async () => {
      const v = await this.vault(vault)
      if (v.migration)
        throw Error(
          'This verified copy is awaiting activation. Open it and review the destination first.',
        )
      if (!writes.length) return [] as Entry[]
      const ids = writes.map((w) => w.entry.id)
      if (new Set(ids).size !== ids.length) throw Error('Overlapping file operations.')
      // The first writes to a brand-new vault have fresh, app-generated IDs. Use
      // insert-only writes so even a key collision aborts the entire import,
      // without two unnecessary IndexedDB lookups for every imported entry.
      const initial = source === 'initial'
      const before: (Entry | undefined)[] = initial
        ? Array.from({ length: ids.length }, () => undefined)
        : await this.files.bulkGet(ids)
      const next: Entry[] = [],
        versions: Snapshot[] = [],
        pending: Dirty[] = [],
        binary: Binary[] = []
      const now = Date.now(),
        missing = new Set<string>()
      const structural = before.some(
        (f, i) => !f || f.path !== writes[i].entry.path || f.deleted !== writes[i].entry.deleted,
      )
      for (const [i, { entry: f, expected, data }] of writes.entries()) {
        const old = before[i]
        if (f.vault !== vault || (old && old.vault !== vault)) throw Error('Vault mismatch.')
        if (old?.rev !== expected || (old && old.kind !== f.kind)) throw new StaleWrite()
        const path = pathOf(f.path)
        if (f.kind !== 'folder' && kindOf(path) !== f.kind) throw Error('Keep the original file type.')
        const file: Entry = {
          ...f,
          path,
          key: vault + (f.deleted ? '#' + f.id : '/' + fold(path)),
          rev: id(),
          edited: old ? now : f.edited,
        }
        if (file.deferred && file.kind !== 'asset')
          throw Error('Only attachments support on-demand download.')
        if (file.kind === 'asset') {
          if (source !== 'remote' && (old?.deferred || file.deferred))
            throw Error('Download ' + path + ' for offline use before editing or moving this item.')
          if (data) {
            file.deferred = undefined
            file.blob = id()
            file.size = data.size
            binary.push({ id: file.blob, vault, data: buffers.get(data)!, type: data.type })
          } else if (file.deferred) {
            if (
              !v.connection ||
              (old && !old.deferred) ||
              file.blob ||
              !Number.isSafeInteger(file.size)
            )
              throw Error('Missing remote attachment metadata.')
          } else if (!file.blob || file.blob !== old?.blob) throw Error('Missing attachment data.')
        }
        if (old && !old.deferred)
          versions.push({ id: id(), file: f.id, vault, time: now, reason, entry: old })
        if (structural && !file.deleted) for (const p of foldersOf(path)) missing.add(p)
        next.push(file)
        if (v.connection && source !== 'remote' && (file.kind !== 'folder' || structural))
          pending.push({ id: f.id, vault, rev: file.rev, queued: now })
      }
      if (structural) {
        const all = await this.entries(vault),
          changed = new Set(ids)
        const active = [...all.filter((e) => !changed.has(e.id)), ...next].filter((e) => !e.deleted)
        checkTree(active)
        const existing = new Set(active.map((f) => f.path))
        for (const p of missing)
          if (!existing.has(p)) next.push(makeEntry(vault, { path: p, kind: 'folder' }))
        if (before.some(Boolean)) await this.files.bulkDelete(ids)
      }
      await this.blobs.bulkAdd(binary)
      await this.history.bulkAdd(versions)
      if (source === 'local') {
        const unresolved = await this.conflicts.bulkGet(ids)
        for (const [i, c] of unresolved.entries()) {
          if (!c) continue
          if (c.vault !== vault) throw Error('Vault mismatch.')
          await this.conflicts.put({ ...c, local: next[i], time: Math.max(Date.now(), c.time + 1) })
        }
      }
      if (initial) await this.files.bulkAdd(next)
      else await this.files.bulkPut(next)
      const layout =
        structural ||
        next.some(
          (f, i) =>
            f.favourite !== before[i]?.favourite ||
            f.pinned !== before[i]?.pinned ||
            f.deferred !== before[i]?.deferred,
        )
      await this.noteChanges(vault, layout ? undefined : ids)
      if (initial) await this.dirty.bulkAdd(pending)
      else await this.dirty.bulkPut(pending)
      if (source === 'remote') await this.dirty.bulkDelete(ids)
      if (reason === 'Typing') {
        for (const file of versions) {
          const excess = await this.history
            .where('[file+time]')
            .between([file.file, 0], [file.file, Infinity])
            .reverse()
            .filter((row) => row.reason === 'Typing')
            .offset(80)
            .primaryKeys()
          if (excess.length) await this.history.bulkDelete(excess)
        }
      }
      return next
    })
  }
  async create(vault: string, path: string, kind: Entry['kind'] = 'note', text = '', data?: Blob) {
    const [f] = await this.commit(
      vault,
      [created(vault, { path: kind === 'note' ? notePath(path) : path, kind, text }, data)],
      'Create',
    )
    return f
  }
  async edit(f: Entry, text: string) {
    if (f.deleted || !['note', 'canvas'].includes(f.kind))
      throw Error('Restore the document before editing.')
    if (text === f.text) return f
    return (await this.commit(f.vault, [change(f, { text })], 'Typing'))[0]
  }
  async saveMergeDraft(original: Conflict, session: string, text: string) {
    const { vault, id: file, local } = original
    if (!session || local.kind !== 'note' || local.vault !== vault || local.id !== file)
      throw Error('Invalid draft.')
    const key = 'merge:' + session
    return this.transaction('rw', [this.files, this.history], async () => {
      const current = await this.files.get(file)
      const prior = await this.history.get(key)
      if (
        !current ||
        current.kind !== 'note' ||
        current.vault !== vault ||
        (prior && (prior.vault !== vault || prior.file !== file || prior.reason !== 'Merge draft'))
      )
        throw new StaleWrite()
      await this.history.put({
        id: key,
        vault,
        file,
        time: Date.now(),
        reason: 'Merge draft',
        entry: { ...local, text },
      })
    })
  }
  async preserveDraft(f: Entry, text: string) {
    const base = stem(f.path).replace(/\.canvas$/i, '')
    const alt =
      base + ' (recovered ' + id().slice(0, 8) + ')' + (f.kind === 'canvas' ? '.canvas' : '.md')
    return this.create(f.vault, alt, f.kind, text)
  }
  async repairLink(source: Entry, ref: Reference, target: Entry) {
    return this.transaction('rw', this.tablesForWrite(), async () => {
      const [latest, destination] = await this.files.bulkGet([source.id, target.id])
      if (
        !latest ||
        latest.rev !== source.rev ||
        !destination ||
        destination.rev !== target.rev ||
        source.vault !== latest.vault
      )
        throw new StaleWrite()
      if (await this.find(source.vault, destination.path + '.md'))
        throw Error('The selected destination is ambiguous. Rename the colliding file first.')
      const text = repairedText(latest, ref, destination)
      return (await this.commit(source.vault, [change(latest, { text })], 'Repair internal link'))[0]
    })
  }
  async restoreVersion(f: Entry, s: Snapshot) {
    if (s.vault !== f.vault || s.file !== f.id || f.kind !== s.entry.kind)
      throw Error('Revision belongs to another file.')
    const data = s.entry.blob ? await this.blob(f.vault, s.entry.blob) : undefined
    return (
      await this.commit(
        f.vault,
        [change(f, { text: s.entry.text, deleted: undefined }, data)],
        'Restore revision',
      )
    )[0]
  }
  async duplicate(f: Entry) {
    if (f.deferred) throw Error('Download this attachment first.')
    if (f.deleted || f.kind === 'folder') throw Error('Select a file to duplicate.')
    const { text, kind, path, vault } = f,
      ext = leaf(path).lastIndexOf('.') > 0 ? path.slice(path.lastIndexOf('.')) : ''
    const base = path.slice(0, path.length - ext.length)
    let target = base + ' copy' + ext,
      i = 2
    while (await this.find(vault, target)) target = base + ' copy ' + i++ + ext
    return this.create(vault, target, kind, text, f.blob ? await this.blob(vault, f.blob) : undefined)
  }
  async move(vault: string, targets: Map<string, string>) {
    const { remapBoard } = await import('../core/canvas.ts')
    return this.transaction('rw', this.tablesForWrite(), async () => {
      const records = (await this.entries(vault)).filter((e) => !e.deleted)
      const roots = records.filter((e) => targets.has(e.id))
      if (roots.length !== targets.size) throw new StaleWrite()
      const moved = new Map<string, string>()
      for (const root of roots) {
        const to = pathOf(targets.get(root.id)!)
        if (root.kind === 'folder' && fold(to).startsWith(fold(root.path) + '/'))
          throw Error('Cannot move a folder inside itself.')
        for (const f of records)
          if (inside(f.path, root.path)) {
            if (moved.has(f.id)) throw Error('Select the parent folder only.')
            moved.set(f.id, to + f.path.slice(root.path.length))
          }
      }
      const updates = rewrites(new LinkIndex(records), moved)
      const paths = new Map<string, string>()
      for (const f of records) if (moved.has(f.id)) paths.set(fold(f.path), moved.get(f.id)!)
      for (const f of records)
        if (f.kind === 'canvas') {
          const text = remapBoard(f.text, paths)
          if (text !== f.text) updates.set(f.id, text)
        }
      const writes = records
        .filter((f) => moved.has(f.id) || updates.has(f.id))
        .map((f) => change(f, { path: moved.get(f.id) ?? f.path, text: updates.get(f.id) ?? f.text }))
      return this.commit(vault, writes, 'Move and update links')
    })
  }
  async relocate(files: Entry[], folder: string) {
    if (!files.length) return []
    return this.move(files[0].vault, new Map(files.map((f) => [f.id, join(folder, leaf(f.path))])))
  }
  async trash(files: Entry[], restore = false) {
    if (!files.length) return []
    const vault = files[0].vault
    return this.transaction('rw', this.tablesForWrite(), async () => {
      const all = await this.entries(vault),
        now = Date.now()
      for (const f of files)
        if (!all.some((e) => f.id === e.id && f.rev === e.rev)) throw new StaleWrite()
      const affected = all.filter(
        (e) =>
          Boolean(e.deleted) === restore &&
          files.some(
            (f) =>
              e.id === f.id ||
              (f.kind === 'folder' && inside(e.path, f.path) && e.deleted === f.deleted),
          ),
      )
      return this.commit(
        vault,
        affected.map((f) => change(f, { deleted: restore ? undefined : now })),
        restore ? 'Restore from trash' : 'Trash',
      )
    })
  }
  async purge(file: Entry, typed: string) {
    if (!file.deleted || typed !== file.path)
      throw Error('Confirm the full path to erase this trashed file.')
    return this.transaction('rw', this.tablesForWrite(), async () => {
      const f = await this.files.get(file.id)
      if (!f?.deleted || f.vault !== file.vault || f.rev !== file.rev) throw new StaleWrite()
      if (
        (await this.dirty.get(f.id)) ||
        (await this.conflicts.get(f.id)) ||
        (await this.bases.get(f.id))
      )
        throw Error('Resolve pending sync before erasing this file.')
      const snapshots = await this.versions(f.vault, f.id)
      await this.blobs.bulkDelete(
        [f, ...snapshots.map((s) => s.entry)].flatMap((e) => (e.blob ? [e.blob] : [])),
      )
      await this.files.delete(f.id)
      await this.noteChanges(f.vault)
      await this.history.bulkDelete(snapshots.map((s) => s.id))
    })
  }
  async log(vault: string, kind: string, detail: string) {
    await this.events.add({ id: id(), vault, at: Date.now(), kind, detail })
  }
  async bindDirectory(name: string, handle: FileSystemDirectoryHandle) {
    const root = id()
    return this.transaction('rw', this.tablesForWrite(), async () => {
      const v = await this.createVault(name, [], {
        provider: 'directory',
        root,
        origin: '',
        account: handle.name,
      })
      await this.directories.add({ id: root, vault: v.id, handle })
      return v
    })
  }
  async attach(vault: string, connection: Connection) {
    await this.transaction('rw', this.tablesForWrite(), async () => {
      const v = await this.vault(vault)
      if (v.connection)
        throw Error('A vault can have only one primary. Make a verified copy to migrate.')
      await this.vaults.put({ ...v, connection })
      await this.dirty.bulkPut(
        (await this.entries(vault))
          .filter((f) => !f.deleted)
          .map((f) => ({ id: f.id, vault, queued: Date.now(), rev: f.rev })),
      )
    })
  }
  async checkDetach(vault: string, expected?: Connection) {
    const v = await this.vault(vault)
    if (expected && JSON.stringify(expected) !== JSON.stringify(v.connection))
      throw Error('The storage connection changed. Review it before disconnecting.')
    if (
      (await this.dirty.where('vault').equals(vault).count()) ||
      (await this.conflicts.where('vault').equals(vault).count())
    )
      throw Error('Unsynced changes remain. Sync or export your working copy before disconnecting.')
    if ((await this.entries(vault)).some((f) => f.deferred && !f.deleted))
      throw Error('Save all online-only attachments for offline use before disconnecting.')
    return v
  }
  async detach(vault: string, expected?: Connection) {
    await this.transaction('rw', this.tablesForWrite(), async () => {
      const v = await this.checkDetach(vault, expected)
      if (v.connection?.provider === 'directory') {
        await this.directories.delete(v.connection.root)
        await this.directoryFiles.where('root').equals(v.connection.root).delete()
      }
      await this.vaults.put({ ...v, connection: undefined })
      await this.bases.where('vault').equals(vault).delete()
      await this.statuses.delete(vault)
    })
  }
}
export const db = new Library()
