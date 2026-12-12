import { mkdir, lstat, rename, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { FileVault } from '../../packages/storage/files.ts'
import { NodeDisk } from '../../packages/storage/disk.ts'
import { segment } from '../../packages/security/paths.ts'
import { id } from '../../packages/core/bytes.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Registry } from '../../packages/storage/registry.ts'
import type { Config } from './config.ts'

export interface VaultRow {
  id: string
  owner: string
  name: string
  created: number
}
export class Vaults {
  db: Registry
  conf: Config
  constructor(db: Registry, conf: Config) {
    this.db = db
    this.conf = conf
  }
  list(user: string) {
    return this.db.all<VaultRow>('SELECT * FROM vaults WHERE owner=? ORDER BY created', user)
  }
  find(user: string, key: string) {
    const v = this.db.one<VaultRow>(
      'SELECT * FROM vaults WHERE owner=? AND id=?',
      user,
      z.uuid().parse(key),
    )
    if (!v) throw new RequestError(404, 'Vault unavailable.')
    return v
  }
  open(user: string, key: string, actor = 'user') {
    const v = this.find(user, key)
    const service = new FileVault(v.id, user, this.db, new NodeDisk(join(this.conf.root, v.id)), actor)
    service.ownerCheck = () => {
      this.find(user, key)
    }
    return service
  }
  async create(user: string, name: string, prepare?: (disk: NodeDisk) => Promise<void>) {
    const clean = segment(name.trim())
    if (this.db.one('SELECT id FROM vaults WHERE owner=? AND name=?', user, clean))
      throw new RequestError(409, 'This server already has a vault with that name.')
    if (
      (await lstat(this.conf.root)).isSymbolicLink() ||
      (await realpath(this.conf.root)) !== this.conf.root
    )
      throw Error('Unsafe vault mount.')
    const key = id(),
      folder = join(this.conf.root, key),
      tmp = join(this.conf.root, '.import-' + key)
    await mkdir(tmp, { mode: 0o700 })
    if (prepare) await prepare(new NodeDisk(tmp))
    await rename(tmp, folder)
    this.db.run('INSERT INTO vaults VALUES (?,?,?,?)', key, user, clean, Date.now())
    return this.find(user, key)
  }
}
