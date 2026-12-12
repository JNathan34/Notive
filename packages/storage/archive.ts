import {
  Reader,
  BlobReader,
  BlobWriter,
  ZipReader,
  ZipWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
} from '@zip.js/zip.js'
import { checkTree, fold, pathOf, inside } from '../security/paths.ts'
import { bytes, decode, kindOf, sha } from '../core/bytes.ts'
import { portable, settingsSchema, type Portable } from './portable.ts'
import type { Library, Bundle } from './db.ts'
import type { Entry } from '../types/index.ts'

type Progress = (done: number, total: number) => void
export type Transfer = { signal?: AbortSignal; progress?: Progress; verifyProgress?: Progress }
export interface Report {
  settings?: Portable
  items: Bundle[]
  skipped: string[]
  warnings: string[]
  verified: boolean
}
const maxCount = 60000,
  maxSize = 512 * 1024 * 1024,
  perFile = 96 * 1024 * 1024,
  manifestLimit = 12 * 1024 * 1024
const manifestName = '.vault/manifest.json'
type Manifest = {
  version: 1
  settings?: Portable
  files: { path: string; sha256: string; favourite?: boolean; pinned?: boolean }[]
}
type Candidate = {
  name: string
  size: number
  modified: number
  folder: boolean
  read: () => Promise<Blob>
  readTextBytes: () => Promise<Uint8Array<ArrayBuffer>>
}

// Queue up to 1 MiB of small inputs for concurrent Web Crypto digests.
// Read attachments and large notes individually to bound memory use.
class FileHashes {
  private readonly hashes = new Map<string, string>()
  private readonly pending: [string, Uint8Array][] = []

  async add(path: string, content: Uint8Array | Blob) {
    if (content instanceof Blob || content.byteLength > 32 * 1024) {
      this.hashes.set(path, await sha(content))
    } else {
      this.pending.push([path, content])
      if (this.pending.length === 32) await this.finish()
    }
  }

  async finish() {
    const batch = this.pending.splice(0)
    await Promise.all(batch.map(async ([path, content]) => this.hashes.set(path, await sha(content))))
    return this.hashes
  }
}

async function prepare(files: Candidate[], options: Transfer, stripRoot: boolean): Promise<Report> {
  if (files.length > maxCount || files.reduce((n, f) => n + f.size, 0) > maxSize)
    throw Error('This archive is too large. Split it into smaller folder exports.')
  options.signal?.throwIfAborted()
  const report: Report = { items: [], skipped: [], warnings: [], verified: false }
  const root = files[0]?.name.split('/')[0]
  const strip =
    stripRoot &&
    !!root &&
    root !== '.vault' &&
    !root.startsWith('.') &&
    files.every((f) => f.name.startsWith(root + '/'))
  let manifest: Manifest | undefined
  const seen = new Set<string>(),
    filesToHash = new FileHashes()
  let done = 0
  for (const f of files) {
    options.signal?.throwIfAborted()
    options.progress?.(++done, files.length)
    options.signal?.throwIfAborted()
    if (!Number.isSafeInteger(f.size) || f.size < 0 || f.size > perFile)
      throw Error('Individual file exceeds the 96 MiB import limit.')
    const name = (strip ? f.name.slice(root.length + 1) : f.name).replace(/\/$/, '')
    if (!name && f.folder) continue
    if (name === manifestName && !f.folder) {
      if (manifest || f.size > manifestLimit) throw Error('Invalid backup manifest.')
      const data: unknown = JSON.parse(await (await f.read()).text())
      if (
        !data ||
        typeof data !== 'object' ||
        !('version' in data) ||
        data.version !== 1 ||
        !('files' in data) ||
        !Array.isArray(data.files)
      )
        throw Error('Unknown backup version. The source was left unchanged.')
      manifest = data as Manifest
      if (manifest.settings) {
        const result = settingsSchema.safeParse(manifest.settings)
        if (result.success) report.settings = result.data
        else
          report.warnings.push(
            'Unrecognised view settings were skipped. File contents are verified separately.',
          )
      }
      continue
    }
    if (
      /(?:^|\/)(?:\.obsidian|\.vault|\.git|\.trash|\.DS_Store|__MACOSX|node_modules)(?:\/|$)/i.test(
        name,
      )
    ) {
      report.skipped.push(name)
      continue
    }
    const path = pathOf(name),
      key = fold(path)
    if (seen.has(key)) throw Error('Duplicate or incompatible path in import: ' + path)
    seen.add(key)
    const kind = f.folder ? 'folder' : kindOf(path)
    // Keep note bytes together for validation, hashing and decoding. Avoid
    // creating and asynchronously re-reading a browser Blob for every short note.
    const content = f.folder
      ? new Uint8Array(0)
      : kind === 'asset'
        ? await f.read()
        : await f.readTextBytes()
    if ((content instanceof Blob ? content.size : content.byteLength) !== f.size)
      throw Error('Corrupt or truncated content in ' + path)
    await filesToHash.add(path, content)
    let text = ''
    if (!(content instanceof Blob) && !f.folder) {
      try {
        text = decode(content)
      } catch {
        throw Error('Convert ' + path + ' to UTF-8 before importing.')
      }
      if (kind === 'canvas')
        try {
          JSON.parse(text)
        } catch {
          report.warnings.push('Invalid canvas JSON retained in ' + path)
        }
    }
    report.items.push({
      file: { path, kind, text, edited: f.modified || Date.now() },
      data: content instanceof Blob ? content : undefined,
    })
  }
  const hashes = await filesToHash.finish()
  options.signal?.throwIfAborted()
  checkTree(report.items.map((i) => i.file))
  if (manifest) {
    if (manifest.files.some((f) => !f || typeof f.path !== 'string' || typeof f.sha256 !== 'string'))
      throw Error('Invalid backup manifest.')
    const byPath = new Map(manifest.files.map((f) => [f.path, f]))
    if (byPath.size !== hashes.size || byPath.size !== manifest.files.length)
      throw Error('Backup file count mismatch.')
    for (const { file } of report.items) {
      const line = byPath.get(file.path)
      if (!line || hashes.get(file.path) !== line.sha256)
        throw Error('Backup hash mismatch at ' + file.path)
      file.pinned = line.pinned === true
      file.favourite = line.favourite === true
    }
    report.verified = true
  }
  if (!report.items.length && !manifest) throw Error('No importable files were found.')
  return report
}
// zip.js reads each header, data descriptor and body separately. Coalesce nearby
// reads while keeping a single bounded window and the library's strict parser.
class ArchiveReader extends Reader<Blob> {
  private readonly source: BlobReader
  private start = 0
  private window: Uint8Array = new Uint8Array(0)

  constructor(blob: Blob) {
    super(blob)
    this.size = blob.size
    this.source = new BlobReader(blob)
  }

  override async readUint8Array(offset: number, length: number) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0)
      throw Error('Invalid ZIP byte range.')
    if (!length || offset >= this.size) return new Uint8Array(0)
    const limit = 256 * 1024
    const end = this.start + this.window.length
    const count = Math.min(this.size - offset, length)
    if (offset >= this.start && offset + count <= end)
      return this.window.slice(offset - this.start, offset - this.start + count)
    if (count >= limit) return this.source.readUint8Array(offset, count)
    // Read ahead for sequential requests. Avoid amplifying isolated random reads.
    const ahead = Math.abs(offset - end) <= 4096 ? limit : count
    const block = await this.source.readUint8Array(offset, Math.min(ahead, this.size - offset))
    this.start = offset
    this.window = block
    return block.slice(0, count)
  }
}

export async function readZip(blob: Blob, options: Transfer = {}) {
  if (blob.size > maxSize) throw Error('ZIP exceeds the 512 MiB browser import limit.')
  options.signal?.throwIfAborted()
  const reader = new ZipReader(new ArchiveReader(blob), { useWebWorkers: false, strictness: 'strict' })
  try {
    const files: Candidate[] = []
    for await (const e of reader.getEntriesGenerator()) {
      options.signal?.throwIfAborted()
      if (e.symlink || e.encrypted)
        throw Error('Remove symbolic links and encrypted entries before importing.')
      if (files.length >= maxCount) throw Error('Too many archive entries.')
      const checks = {
        checkSignature: true,
        checkOverlappingEntry: true,
        signal: options.signal,
      }
      files.push({
        name: e.filename,
        size: e.uncompressedSize,
        folder: e.directory,
        modified: e.lastModDate?.getTime(),
        read: async () => (e.directory ? new Blob() : e.getData(new BlobWriter(), checks)),
        readTextBytes: async () =>
          e.directory ? new Uint8Array(0) : e.getData(new Uint8ArrayWriter(), checks),
      })
    }
    return await prepare(files, options, !files.some((f) => f.name === manifestName))
  } finally {
    await reader.close()
  }
}
export function readFolder(files: File[], options: Transfer = {}) {
  return prepare(
    files.map((f) => ({
      name: f.webkitRelativePath || f.name,
      size: f.size,
      modified: f.lastModified,
      folder: false,
      read: async () => f,
      readTextBytes: async () => new Uint8Array(await f.arrayBuffer()),
    })),
    options,
    true,
  )
}
export async function exportZip(db: Library, vault: string, folder = '', options: Transfer = {}) {
  options.signal?.throwIfAborted()
  const bundle = await db.transaction('r', db.vaults, db.files, db.blobs, async () => {
    const v = await db.vault(vault)
    const entries = (await db.entries(vault)).filter((f) => !f.deleted && inside(f.path, folder))
    const files: { entry: Entry; data: Blob | string }[] = []
    if (entries.length + 1 > maxCount)
      throw Error('Too many files for one verified ZIP. Export smaller folders separately.')
    if (entries.some((f) => f.deferred))
      throw Error(
        'Download online-only attachments from Sync activity before exporting or copying this vault.',
      )
    for (const entry of entries) {
      options.signal?.throwIfAborted()
      files.push({
        entry,
        data: entry.blob ? await db.blob(vault, entry.blob) : entry.text,
      })
    }
    return { files, settings: portable(v, entries, !folder) }
  })
  const archive = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  const filesToHash = new FileHashes()
  let done = 0
  let totalSize = 0
  for (const { entry: f, data } of bundle.files) {
    options.signal?.throwIfAborted()
    const content = typeof data === 'string' ? bytes(data) : data
    const size = content instanceof Blob ? content.size : content.byteLength
    totalSize += size
    if (size > perFile)
      throw Error('File exceeds verified export limit. Download ' + f.path + ' separately.')
    if (totalSize > maxSize)
      throw Error('Too much data for one verified ZIP. Export smaller folders separately.')
    options.progress?.(++done, bundle.files.length)
    options.signal?.throwIfAborted()
    const reader = content instanceof Blob ? new BlobReader(content) : new Uint8ArrayReader(content)
    await archive.add(f.path, f.kind === 'folder' ? undefined : reader, {
      directory: f.kind === 'folder',
      lastModDate: new Date(f.edited),
      signal: options.signal,
    })
    await filesToHash.add(f.path, content)
  }
  const hashes = await filesToHash.finish()
  const manifest: Manifest = {
    version: 1,
    settings: bundle.settings,
    files: bundle.files.map(({ entry }) => ({
      path: entry.path,
      sha256: hashes.get(entry.path)!,
      favourite: entry.favourite,
      pinned: entry.pinned,
    })),
  }
  options.signal?.throwIfAborted()
  const index = bytes(JSON.stringify(manifest))
  if (index.byteLength > manifestLimit || totalSize + index.byteLength > maxSize)
    throw Error('The backup and its file list are too large. Export smaller folders separately.')
  await archive.add(manifestName, new Uint8ArrayReader(index), { signal: options.signal })
  const blob = await archive.close()
  if (!(await readZip(blob, { signal: options.signal, progress: options.verifyProgress })).verified)
    throw Error('Export verification failed.')
  options.signal?.throwIfAborted()
  return blob
}
import { mobileHost } from '../providers/shell.ts'
export async function download(blob: Blob, name: string) {
  const mobile = mobileHost()
  if (mobile) return mobile.save(blob, name)
  const url = URL.createObjectURL(blob),
    a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
