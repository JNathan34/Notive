import * as fs from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { pathOf, segment, fold } from '../security/paths.ts'
import { RequestError } from '../providers/http.ts'
import type { Disk, Stat } from './files.ts'

const absent = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'
async function syncDirectory(dir: string) {
  if (process.platform === 'win32') return
  const h = await fs.open(dir, 'r')
  try {
    await h.sync()
  } finally {
    await h.close()
  }
}
export class NodeDisk implements Disk {
  root: string
  constructor(root: string) {
    this.root = resolve(root)
  }
  async ready() {
    const stat = await fs.lstat(this.root)
    if (stat.isSymbolicLink() || !stat.isDirectory() || (await fs.realpath(this.root)) !== this.root)
      throw Error('Select an existing, non-symlink vault directory.')
  }
  private async locate(raw: string, parents = false) {
    await this.ready()
    const parts = pathOf(raw).split('/'),
      file = parts.pop()!
    let base = this.root
    for (const p of parts) {
      const next = join(base, p)
      if (parents)
        try {
          await fs.mkdir(next, { mode: 0o700 })
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        }
      const stat = await fs.lstat(next)
      if (stat.isSymbolicLink() || !stat.isDirectory())
        throw Error('A vault path contains a link or non-directory.')
      base = next
    }
    const full = join(base, file)
    if (!full.startsWith(this.root + sep) || (await fs.realpath(base)) !== base)
      throw Error('Unsafe vault path.')
    return full
  }
  async stat(path: string): Promise<Stat | undefined> {
    try {
      const f = await this.locate(path)
      const s = await fs.lstat(f, { bigint: true })
      if (s.isSymbolicLink() || !s.isFile() || s.nlink !== 1n)
        throw Error('Refusing an unsafe or linked file.')
      return {
        path,
        stamp: [s.dev, s.ino, s.mtimeNs, s.ctimeNs, s.size].join('-'),
        inode: String(s.dev) + ':' + String(s.ino),
        size: Number(s.size),
        modified: Number(s.mtimeMs),
      }
    } catch (e) {
      if (absent(e)) {
        await this.ready()
        return
      }
      throw e
    }
  }
  async scan(dirs?: string[]) {
    await this.ready()
    const out: Stat[] = []
    const walk = async (dir: string, prefix: string) => {
      const seen = new Set<string>()
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        if (/^(?:\.obsidian|\.git|\.vault|\.trash|\.DS_Store|\.folio-.+\.tmp)$/i.test(e.name)) continue
        if (e.isSymbolicLink()) throw Error('Symbolic links are unsupported in a vault.')
        const p = prefix + segment(e.name)
        if (p !== prefix + e.name) throw Error('A file name needs Unicode normalisation before sync.')
        pathOf(p)
        if (seen.has(fold(e.name))) throw Error('Names differ only by case.')
        seen.add(fold(e.name))
        if (e.isDirectory()) {
          dirs?.push(p)
          await walk(join(dir, e.name), p + '/')
        } else {
          const stat = await this.stat(p)
          if (!stat) throw new RequestError(409, 'The folder changed during the scan. Retry.')
          out.push(stat)
        }
      }
    }
    await walk(this.root, '')
    await this.ready()
    return out
  }
  async folders() {
    const dirs: string[] = []
    await this.scan(dirs)
    return dirs
  }
  private async regular<T>(path: string, read: (handle: fs.FileHandle, size: bigint) => Promise<T>) {
    const file = await this.locate(path)
    const before = await fs.lstat(file, { bigint: true })
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n)
      throw Error('Refusing an unsafe or linked file.')
    // The path and the open handle must still identify the same regular file.
    // Some hosts lack O_NOFOLLOW. A directory check alone cannot verify the leaf.
    const check = (current: typeof before) => {
      if (
        !current.isFile() ||
        current.nlink !== 1n ||
        current.dev !== before.dev ||
        current.ino !== before.ino ||
        current.mtimeNs !== before.mtimeNs ||
        current.ctimeNs !== before.ctimeNs ||
        current.size !== before.size
      )
        throw new RequestError(412, 'File changed during read. Retry with a fresh listing.')
    }
    const handle = await fs.open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    )
    try {
      check(await handle.stat({ bigint: true }))
      const data = await read(handle, before.size)
      check(await handle.stat({ bigint: true }))
      check(await fs.lstat(file, { bigint: true }))
      if ((await fs.realpath(dirname(file))) !== dirname(file))
        throw Error('Folder identity changed during read.')
      return data
    } finally {
      await handle.close()
    }
  }
  async read(path: string) {
    return this.regular(path, async (handle, size) => {
      if (size > 96n * 1024n * 1024n)
        throw new RequestError(413, 'File exceeds the 96 MiB device limit.')
      const bytes = new Uint8Array(Number(size))
      let offset = 0
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        if (offset + chunk.byteLength > bytes.length)
          throw new RequestError(412, 'File grew during read.')
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      if (offset !== bytes.length) throw new RequestError(412, 'File was truncated during read.')
      return bytes
    })
  }
  async hash(path: string) {
    return this.regular(path, async (handle, size) => {
      const sum = createHash('sha256')
      let count = 0n
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        count += BigInt(chunk.byteLength)
        if (count > size) throw new RequestError(412, 'File grew while computing its checksum.')
        sum.update(chunk)
      }
      if (count !== size)
        throw new RequestError(412, 'File was truncated while computing its checksum.')
      return sum.digest('hex')
    })
  }
  private staging(dest: string, revision: string) {
    if (!/^[a-f0-9-]{36}$/i.test(revision)) throw Error('Invalid staging identifier.')
    return join(dirname(dest), '.folio-' + revision + '.tmp')
  }
  // At this point only the pending source and destination may point to
  // the temporary inode. Finish a publication only after checking both.
  private async finishLink(src: string, dst: string, expected: string) {
    const read = await fs.open(dst, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const stat = await read.stat({ bigint: true })
      if (!stat.isFile() || stat.nlink !== 2n || stat.size > 96n * 1024n * 1024n)
        throw Error('Interrupted publication needs review.')
      const digest = createHash('sha256')
      for await (const chunk of read.createReadStream({ autoClose: false })) digest.update(chunk)
      if (digest.digest('hex') !== expected)
        throw new RequestError(412, 'File changed during a move. Inspect both paths.')
      await syncDirectory(dirname(dst))
      for (const path of [src, dst]) {
        const item = await fs.lstat(path, { bigint: true })
        if (
          !item.isFile() ||
          item.isSymbolicLink() ||
          item.nlink !== 2n ||
          item.dev !== stat.dev ||
          item.ino !== stat.ino ||
          item.mtimeNs !== stat.mtimeNs ||
          item.ctimeNs !== stat.ctimeNs
        )
          throw new RequestError(412, 'File identity changed. Keep both copies for review.')
      }
    } finally {
      await read.close()
    }
    await fs.unlink(src)
    await syncDirectory(dirname(src))
  }
  async recoverLink(path: string, revision: string, hash: string, from?: string) {
    let dst: string, src: string
    try {
      dst = await this.locate(path)
      const info = await fs.lstat(dst, { bigint: true })
      if (!info.isFile() || info.nlink !== 2n) return
      src = from ? await this.locate(from) : this.staging(dst, revision)
      if (src === dst) return
      const original = await fs.lstat(src, { bigint: true })
      if (!original.isFile() || original.ino !== info.ino || original.dev !== info.dev) return
    } catch (e) {
      if (absent(e)) return
      throw e
    }
    await this.finishLink(src, dst, hash)
  }
  async install(path: string, bytes: Uint8Array, expected?: string, revision?: string) {
    const dest = await this.locate(path, true),
      dir = dirname(dest),
      temp = this.staging(dest, revision ?? randomUUID())
    const h = await fs.open(temp, 'wx', 0o600)
    try {
      try {
        await h.writeFile(bytes)
        await h.sync()
      } finally {
        await h.close()
      }
      const current = await this.stat(path)
      if (expected) {
        if (!current || (await this.hash(path)) !== expected)
          throw new RequestError(412, 'File changed externally.')
        await fs.rename(temp, dest)
      } else {
        if (current) throw new RequestError(409, 'File already exists.')
        await fs.link(temp, dest)
        await syncDirectory(dir)
        await fs.unlink(temp)
      }
      await syncDirectory(dir)
    } finally {
      await fs.unlink(temp).catch((e) => {
        if (!absent(e)) throw e
      })
    }
  }
  async move(from: string, to: string, hash: string) {
    const src = await this.locate(from),
      dst = await this.locate(to, true)
    const before = await this.stat(from),
      target = await this.stat(to)
    if (!before || (await this.hash(from)) !== hash || (target && target.inode !== before.inode))
      throw new RequestError(412, 'Move blocked by an external change.')
    if (target) {
      if (fold(from) !== fold(to))
        throw new RequestError(409, 'Destination refers to an existing file.')
      // A case-insensitive volume may expose both spellings of a single entry.
      await fs.rename(src, dst)
      await syncDirectory(dirname(src))
      if (dirname(src) !== dirname(dst)) await syncDirectory(dirname(dst))
      return
    }
    await fs.link(src, dst)
    await this.finishLink(src, dst, hash)
  }
  async remove(path: string, hash: string) {
    const target = await this.locate(path)
    if ((await this.hash(path)) !== hash)
      throw new RequestError(412, 'Deletion blocked by an external change.')
    await fs.unlink(target)
    await syncDirectory(dirname(target))
  }
  async mkdir(path: string) {
    const target = await this.locate(path, true)
    try {
      await fs.mkdir(target, { mode: 0o700 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      const st = await fs.lstat(target)
      if (st.isSymbolicLink() || !st.isDirectory()) throw Error('Unsafe folder.')
    }
  }
  async space() {
    const s = await fs.statfs(this.root)
    return s.bavail * s.bsize
  }
}
