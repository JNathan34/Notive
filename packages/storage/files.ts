import { id, sha } from '../core/bytes.ts'
import { fold, pathOf, checkTree } from '../security/paths.ts'
import { serverCapabilities, type Provider } from '../providers/index.ts'
import { RequestError } from '../providers/http.ts'
import type { RemoteFile } from '../types/index.ts'
import type { Registry } from './registry.ts'
export interface Stat {
  path: string
  stamp: string
  inode: string
  size: number
  modified: number
}
export interface Disk {
  scan(dirs?: string[]): Promise<Stat[]>
  folders?(): Promise<string[]>
  stat(path: string): Promise<Stat | undefined>
  hash(path: string): Promise<string>
  read(path: string): Promise<Uint8Array<ArrayBuffer>>
  install(path: string, bytes: Uint8Array, expected?: string, revision?: string): Promise<void>
  recoverLink?(target: string, revision: string, hash: string, from?: string): Promise<void>
  move(from: string, to: string, hash: string): Promise<void>
  remove(path: string, hash: string): Promise<void>
  mkdir(path: string): Promise<void>
  space(): Promise<number>
}
interface Row extends RemoteFile {
  hash: string
  stamp: string
  inode: string
  deleted?: number
}
type Version = {
  token: string
  vault: string
  file: string
  path: string
  hash: string
  rev: string
  time: number
  reason: string
  data: Uint8Array
}
interface Intent {
  action: 'create' | 'write' | 'trash' | 'move'
  actor: string
  op: string
  signature: string
  old?: RemoteFile
  next: RemoteFile
  prior?: string
}
interface Lease {
  tail: Promise<void>
}
const locks = new WeakMap<Registry, Map<string, Lease>>()
export function metadata(r: RemoteFile): RemoteFile {
  return { id: r.id, path: r.path, hash: r.hash, size: r.size, modified: r.modified, rev: r.rev }
}
export class FileVault implements Provider {
  readonly vault: string
  readonly owner: string
  readonly db: Registry
  readonly disk: Disk
  readonly capabilities = serverCapabilities
  readonly actor: string
  ownerCheck?: () => void
  guard?: () => void
  constructor(vault: string, owner: string, db: Registry, disk: Disk, actor = 'user') {
    this.vault = vault
    this.owner = owner
    this.db = db
    this.disk = disk
    this.actor = actor
  }
  async health() {
    return { account: this.owner, free: await this.disk.space(), capabilities: this.capabilities }
  }
  private async exclusive<T>(fn: () => Promise<T>) {
    const queue = locks.get(this.db) ?? new Map<string, Lease>()
    locks.set(this.db, queue)
    const wait = queue.get(this.vault)?.tail ?? Promise.resolve()
    let release!: () => void
    const mine = {
      tail: new Promise<void>((res) => {
        release = res
      }),
    }
    queue.set(this.vault, mine)
    await wait
    try {
      this.ownerCheck?.()
      await this.recover()
      this.ownerCheck?.()
      return await fn()
    } finally {
      release()
      if (queue.get(this.vault) === mine) queue.delete(this.vault)
    }
  }
  private save(file: RemoteFile, stat?: Stat, deleted?: number) {
    this.db.run(
      'INSERT INTO files(vault,id,path,key,hash,rev,size,modified,stamp,inode,deleted) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(vault,id) DO UPDATE SET path=excluded.path,key=excluded.key,hash=excluded.hash,rev=excluded.rev,size=excluded.size,modified=excluded.modified,stamp=excluded.stamp,inode=excluded.inode,deleted=excluded.deleted',
      this.vault,
      file.id,
      file.path,
      deleted ? null : fold(file.path),
      file.hash!,
      file.rev,
      file.size,
      file.modified,
      stat?.stamp ?? null,
      stat?.inode ?? null,
      deleted ?? null,
    )
  }
  private finish(intent: Intent, stat?: Stat) {
    const { db, vault } = this,
      { next, actor, action, signature, op, prior } = intent
    db.tx(() => {
      this.save(next, stat, action === 'trash' ? Date.now() : undefined)
      db.run(
        'INSERT INTO receipts VALUES (?,?,?,?,?)',
        vault,
        op,
        signature,
        JSON.stringify(next),
        Date.now(),
      )
      db.run(
        'INSERT INTO audits VALUES (?,?,?,?,?,?,?,?,?)',
        id(),
        vault,
        actor,
        action,
        next.path,
        next.id,
        prior ?? null,
        next.rev,
        Date.now(),
      )
      db.run('DELETE FROM intents WHERE vault=?', vault)
    })
  }
  private async recover() {
    const { db, vault, disk } = this
    const row = db.one<{ payload: string }>('SELECT payload FROM intents WHERE vault=?', vault)
    if (!row) return
    const intent = JSON.parse(row.payload) as Intent
    const { action, next, old } = intent
    if (action === 'move' || action === 'create')
      await disk.recoverLink?.(next.path, next.rev, next.hash!, old?.path)
    const current = await disk.stat(next.path)
    const hash = current ? await disk.hash(next.path) : undefined
    const previous = action === 'move' && old ? await disk.stat(old.path) : undefined
    const completed =
      action === 'trash'
        ? !current
        : hash === next.hash && (action !== 'move' || !previous || previous.inode === current?.inode)
    if (completed) {
      this.finish(intent, current)
      return
    }
    const untouched =
      action === 'move'
        ? !!previous && !current && (await disk.hash(old!.path)) === old!.hash
        : action === 'create'
          ? !current
          : hash === old?.hash
    if (untouched) {
      db.run('DELETE FROM intents WHERE vault=?', vault)
      return
    }
    throw Error(
      'Interrupted file operation needs review. Preserve the files and state volume before recovery.',
    )
  }
  private async reconcile(dirs: string[]) {
    const { db, vault, disk } = this,
      stats = await disk.scan(dirs)
    checkTree(stats.map((s) => ({ path: s.path, kind: 'file' })))
    const prior = db.all<Row>(
      'SELECT * FROM files WHERE vault=? AND (deleted IS NULL OR deleted<0) ORDER BY deleted IS NULL DESC',
      vault,
    )
    const byPath = new Map<string, Row>(),
      byInode = new Map<string, Row>()
    for (const row of prior) {
      if (!byPath.has(row.path)) byPath.set(row.path, row)
      if (row.inode && !byInode.has(row.inode)) byInode.set(row.inode, row)
    }
    const seen = new Set<string>(),
      all: RemoteFile[] = [],
      changed: { meta: RemoteFile; stat: Stat }[] = []
    const present = new Set(stats.map((s) => s.path))
    for (const st of stats) {
      const match = byInode.get(st.inode)
      const old = byPath.get(st.path) ?? (match && !present.has(match.path) ? match : undefined)
      const hash = old?.stamp === st.stamp ? old.hash : await disk.hash(st.path)
      const stable = !!old && old.path === st.path && old.hash === hash && !old.deleted
      const file: RemoteFile = {
        path: st.path,
        hash,
        rev: stable ? old.rev : id(),
        id: old?.id ?? id(),
        size: st.size,
        modified: st.modified,
      }
      if (seen.has(file.id)) throw Error('File identity conflict. Verify external moves.')
      all.push(file)
      seen.add(file.id)
      if (!stable || old.stamp !== st.stamp) changed.push({ meta: file, stat: st })
    }
    const gone = prior.filter((f) => !seen.has(f.id) && !f.deleted)
    if (changed.length || gone.length)
      db.tx(() => {
        for (const f of gone)
          db.run('UPDATE files SET deleted=?,key=NULL WHERE vault=? AND id=?', -Date.now(), vault, f.id)
        for (const { meta } of changed)
          db.run('UPDATE files SET key=NULL WHERE vault=? AND id=?', vault, meta.id)
        for (const { meta, stat } of changed) this.save(meta, stat)
      })
    return all
  }
  async list() {
    return this.exclusive(async () => {
      const folders: string[] = [],
        files = await this.reconcile(folders)
      const removed = this.db
        .all<{ id: string }>('SELECT id FROM files WHERE vault=? AND deleted>0', this.vault)
        .map((r) => r.id)
      return { files, folders, removed, complete: true }
    })
  }
  private async current(file: RemoteFile) {
    const row = this.db.one<Row>(
      'SELECT * FROM files WHERE vault=? AND id=? AND deleted IS NULL',
      this.vault,
      file.id,
    )
    if (!row || row.rev !== file.rev || row.path !== file.path)
      throw new RequestError(412, 'File changed. Refresh it before writing.')
    const data = await this.disk.read(row.path)
    if ((await sha(data)) !== row.hash)
      throw new RequestError(412, 'The file changed outside the app. Refresh it first.')
    return { row, data }
  }
  read(file: RemoteFile) {
    return this.exclusive(async () => new Blob([(await this.current(file)).data]))
  }
  async folders() {
    return this.exclusive(async () => (this.disk.folders ? this.disk.folders() : []))
  }
  folder(path: string) {
    return this.exclusive(async () => {
      this.ownerCheck?.()
      this.guard?.()
      await this.disk.mkdir(pathOf(path))
      this.db.run(
        'INSERT INTO audits VALUES (?,?,?,?,?,?,?,?,?)',
        id(),
        this.vault,
        this.actor,
        'folder',
        path,
        null,
        null,
        null,
        Date.now(),
      )
    })
  }
  write(path: string, data: Blob, expected: RemoteFile | undefined, op: string) {
    return this.mutate(expected ? 'write' : 'create', path, expected, op, data)
  }
  move(file: RemoteFile, path: string, op: string) {
    return this.mutate('move', path, file, op)
  }
  async trash(file: RemoteFile, op: string) {
    await this.mutate('trash', file.path, file, op)
  }
  private async mutate(
    action: Intent['action'],
    raw: string,
    expected: RemoteFile | undefined,
    op: string,
    blob?: Blob,
  ) {
    const { vault, disk, db, actor } = this,
      path = pathOf(raw)
    if (!op || op.length > 200) throw Error('Invalid operation key.')
    if (blob && blob.size > 96 * 1024 * 1024)
      throw new RequestError(413, 'File exceeds the upload limit.')
    const data = blob ? new Uint8Array(await blob.arrayBuffer()) : undefined
    const content = data ? await sha(data) : undefined
    const signature = await sha(
      JSON.stringify([actor, action, path, expected?.id, expected?.rev, content]),
    )
    return this.exclusive(async () => {
      const receipt = db.one<{ result: string; signature: string }>(
        'SELECT result,signature FROM receipts WHERE vault=? AND op=?',
        vault,
        op,
      )
      if (receipt) {
        if (receipt.signature !== signature) throw new RequestError(409, 'Operation key already used.')
        return JSON.parse(receipt.result) as RemoteFile
      }
      if (action === 'write' && expected?.path !== path) throw Error('Use a separate move operation.')
      const prior = expected ? await this.current(expected) : undefined
      const twin = db.one<Row>('SELECT * FROM files WHERE vault=? AND key=?', vault, fold(path))
      if (twin && twin.id !== expected?.id) throw new RequestError(409, 'Destination exists.')
      if (!expected && (await disk.stat(path))) throw new RequestError(409, 'File already exists.')
      if (action === 'move' && expected?.path === path) return metadata(prior!.row)
      if (action === 'move') {
        const st = await disk.stat(path)
        if (st && st.inode !== prior?.row.inode)
          throw new RequestError(409, 'Destination exists on disk.')
      }
      const next = {
        id: prior?.row.id ?? id(),
        path,
        hash: content ?? prior!.row.hash,
        rev: id(),
        size: data?.byteLength ?? prior!.row.size,
        modified: Date.now(),
      }
      const intent: Intent = {
        action,
        actor,
        op,
        signature,
        old: prior ? metadata(prior.row) : undefined,
        next,
        prior: prior ? id() : undefined,
      }
      this.ownerCheck?.()
      this.guard?.()
      db.tx(() => {
        if (prior)
          db.run(
            'INSERT INTO versions VALUES (?,?,?,?,?,?,?,?,?)',
            intent.prior!,
            vault,
            prior.row.id,
            prior.row.path,
            prior.row.hash,
            prior.row.rev,
            Date.now(),
            action,
            prior.data,
          )
        db.run('INSERT INTO intents VALUES (?,?,?,?)', vault, op, JSON.stringify(intent), Date.now())
      })
      if (action === 'trash') await disk.remove(path, prior!.row.hash)
      else if (action === 'move') await disk.move(prior!.row.path, path, prior!.row.hash)
      else await disk.install(path, data!, prior?.row.hash, next.rev)
      const stat = await disk.stat(path)
      if (action === 'trash' ? !!stat : !stat || (await disk.hash(path)) !== next.hash)
        throw Error('Disk write verification failed. Recovery is required.')
      this.finish(intent, stat)
      return next
    })
  }
  async history(file: RemoteFile) {
    return this.db
      .all<Version>(
        'SELECT token,file,path,hash,rev,time,length(data) AS size FROM versions WHERE vault=? AND file=? ORDER BY time DESC LIMIT 100',
        this.vault,
        file.id,
      )
      .map((r) => ({
        id: r.token,
        path: r.path,
        hash: r.hash,
        rev: r.rev,
        modified: r.time,
        size: (r as unknown as { size: number }).size,
      }))
  }
  async version(file: string, token: string) {
    const copy = this.db.one<Version>(
      'SELECT * FROM versions WHERE vault=? AND file=? AND token=?',
      this.vault,
      file,
      token,
    )
    if (!copy || (await sha(copy.data)) !== copy.hash)
      throw Error('Missing or damaged recovery version.')
    return { path: copy.path, rev: copy.rev, blob: new Blob([new Uint8Array(copy.data)]) }
  }
}
