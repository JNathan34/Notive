import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js'
import { open, rename, readFile, unlink, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { id, sha, bytes } from '../../packages/core/bytes.ts'
import { readZip } from '../../packages/storage/archive.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Vaults, VaultRow } from './vaults.ts'

interface Backup {
  id: string
  vault: string
  hash: string
  size: number
  created: number
}
export class Backups {
  vaults: Vaults
  pending = new Set<string>()
  onSnapshot?: (user: string, entry: Backup) => Promise<void>
  constructor(vaults: Vaults) {
    this.vaults = vaults
  }
  list(user: string, key: string) {
    this.vaults.find(user, key)
    return this.vaults.db.all<Backup>('SELECT * FROM backups WHERE vault=? ORDER BY created DESC', key)
  }
  private path(id: string) {
    return join(this.vaults.conf.backups, id + '.zip')
  }
  async read(user: string, vault: string, token: string) {
    const entry = this.list(user, vault).find((b) => b.id === token)
    if (!entry) throw new RequestError(404, 'Backup unavailable.')
    const path = this.path(entry.id)
    const stat = await lstat(path)
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== entry.size)
      throw Error('Backup size mismatch.')
    const data = new Uint8Array(await readFile(path))
    if ((await sha(data)) !== entry.hash) throw Error('Backup integrity check failed.')
    return data
  }
  async restore(user: string, vault: string, token: string, name: string) {
    const report = await readZip(new Blob([await this.read(user, vault, token)]))
    if (!report.verified || report.skipped.length)
      throw Error('Restore blocked. Check this backup manually.')
    return this.vaults.create(user, name, async (disk) => {
      for (const { file, data } of report.items) {
        if (file.kind === 'folder') {
          await disk.mkdir(file.path)
          continue
        }
        const buf = data ? new Uint8Array(await data.arrayBuffer()) : bytes(file.text ?? '')
        await disk.install(file.path, buf)
        if ((await disk.hash(file.path)) !== (await sha(buf)))
          throw Error('Restore write verification failed.')
      }
    })
  }
  async create(user: string, key: string) {
    const { db, conf } = this.vaults,
      service = this.vaults.open(user, key)
    if (this.pending.has(key)) throw new RequestError(409, 'A backup is already running.')
    this.pending.add(key)
    let ok = 0
    try {
      const { files, folders } = await service.list()
      if (!files.length && this.list(user, key).length)
        throw new RequestError(409, 'An empty vault cannot replace an existing backup.')
      if (
        files.length + folders.length > 59000 ||
        files.reduce((sum, f) => sum + f.size, 0) > 490 * 1024 * 1024
      )
        throw new RequestError(
          413,
          'Snapshot exceeds the built-in ZIP limit. Back up the mounted volumes separately.',
        )
      const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
      const entries: { path: string; sha256: string }[] = []
      const empty = await sha('')
      for (const path of folders) {
        await writer.add(path, undefined, { directory: true })
        entries.push({ path, sha256: empty })
      }
      for (const f of files) {
        const data = await service.read(f)
        await writer.add(f.path, new BlobReader(data), { lastModDate: new Date(f.modified) })
        entries.push({ path: f.path, sha256: f.hash! })
      }
      const current = await service.list()
      const revisions = new Map(files.map((f) => [f.id, f.rev]))
      if (
        JSON.stringify(current.folders.sort()) !== JSON.stringify(folders.sort()) ||
        current.files.length !== files.length ||
        current.files.some((f) => revisions.get(f.id) !== f.rev)
      )
        throw new RequestError(409, 'Files changed during backup. Retry when idle.')
      await writer.add(
        '.vault/manifest.json',
        new BlobReader(new Blob([JSON.stringify({ version: 1, files: entries })])),
      )
      const blob = await writer.close()
      if (!(await readZip(blob)).verified) throw Error('Could not verify the backup.')
      const entry: Backup = {
        id: id(),
        vault: key,
        hash: await sha(blob),
        size: blob.size,
        created: Date.now(),
      }
      const dest = this.path(entry.id),
        tmp = dest + '.part'
      const file = await open(tmp, 'wx', 0o600)
      try {
        await file.writeFile(new Uint8Array(await blob.arrayBuffer()))
        await file.sync()
      } finally {
        await file.close()
      }
      if ((await sha(await readFile(tmp))) !== entry.hash)
        throw Error('Backup disk verification failed.')
      await rename(tmp, dest)
      db.run(
        'INSERT INTO backups VALUES (?,?,?,?,?)',
        entry.id,
        key,
        entry.hash,
        entry.size,
        entry.created,
      )
      ok = 1
      for (const old of this.list(user, key).slice(conf.retention)) {
        await unlink(this.path(old.id))
        db.run('DELETE FROM backups WHERE id=? AND vault=?', old.id, key)
      }
      await this.onSnapshot?.(user, entry)
      return entry
    } finally {
      this.pending.delete(key)
      db.run('INSERT OR REPLACE INTO backup_status VALUES (?,?,?)', key, Date.now(), ok)
    }
  }
  start() {
    const { db, conf } = this.vaults
    let active = false,
      closed = false
    const tick = async () => {
      if (active || closed || !conf.interval) return
      active = true
      try {
        const due = db.all<VaultRow>(
          'SELECT v.* FROM vaults v LEFT JOIN backup_status b ON b.vault=v.id WHERE b.time IS NULL OR b.time<?',
          Date.now() - conf.interval,
        )
        for (const v of due) {
          if (closed) break
          try {
            await this.create(v.owner, v.id)
          } catch {
            console.error('Scheduled vault backup failed. See authenticated diagnostics.')
          }
        }
      } finally {
        active = false
      }
    }
    const timer = setInterval(
      () => {
        void tick().catch(() => console.error('Backup scheduler unavailable.'))
      },
      Math.min(300000, Math.max(30000, conf.interval)),
    )
    timer.unref()
    return async () => {
      closed = true
      clearInterval(timer)
      while (active) await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}
