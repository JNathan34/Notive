import type { Disk, Stat } from '../storage/files.ts'
import { sha, id } from '../core/bytes.ts'
export class TestDisk implements Disk {
  files = new Map<string, { data: Uint8Array<ArrayBuffer>; stat: Stat }>()
  crash?: 'before' | 'after' | 'move' | 'delete'
  async scan() {
    return [...this.files.values()].map((f) => f.stat)
  }
  async stat(path: string) {
    return this.files.get(path)?.stat
  }
  async hash(path: string) {
    return sha(await this.read(path))
  }
  async read(path: string) {
    const file = this.files.get(path)
    if (!file) throw Error('missing file')
    return file.data.slice()
  }
  async install(path: string, data: Uint8Array, expected?: string) {
    if (this.crash === 'before') throw Error('Power interrupted before replace')
    if (expected && (await this.hash(path)) !== expected) throw Error('Changed externally')
    this.files.set(path, {
      data: new Uint8Array(data),
      stat: { path, inode: id(), stamp: id(), size: data.byteLength, modified: Date.now() },
    })
    if (this.crash === 'after') throw Error('Power interrupted after replace')
  }
  async move(from: string, to: string) {
    const file = this.files.get(from)!
    this.files.set(to, { ...file, stat: { ...file.stat, path: to, stamp: id() } })
    this.files.delete(from)
    if (this.crash === 'move') throw Error('Power interrupted after move')
  }
  async remove(path: string) {
    this.files.delete(path)
    if (this.crash === 'delete') throw Error('Power interrupted during removal')
  }
  async mkdir(_path: string) {}
  async space() {
    return 1000000
  }
}
