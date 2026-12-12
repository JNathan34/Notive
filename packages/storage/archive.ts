import { BlobReader, BlobWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import { checkTree, fold, pathOf, inside } from '../security/paths.ts'
import { decode, kindOf, sha } from '../core/bytes.ts'
import { portable, settingsSchema, type Portable } from './portable.ts'
import type { Library, Bundle } from './db.ts'
import type { Entry } from '../types/index.ts'

export type Transfer = { signal?: AbortSignal; progress?: (done: number, total: number) => void }
export interface Report {
  settings?: Portable
  items: Bundle[]
  skipped: string[]
  warnings: string[]
  verified: boolean
}
const maxCount = 60000,
  maxSize = 512 * 1024 * 1024,
  perFile = 96 * 1024 * 1024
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
}

async function prepare(files: Candidate[], options: Transfer, stripRoot: boolean): Promise<Report> {
  if (files.length > maxCount || files.reduce((n, f) => n + f.size, 0) > maxSize)
    throw Error('This archive is too large. Split it into smaller folder exports.')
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
    hashes = new Map<string, string>()
  let done = 0
  for (const f of files) {
    options.signal?.throwIfAborted()
    options.progress?.(++done, files.length)
    if (!Number.isSafeInteger(f.size) || f.size < 0 || f.size > perFile)
      throw Error('Individual file exceeds the 96 MiB import limit.')
    const name = (strip ? f.name.slice(root.length + 1) : f.name).replace(/\/$/, '')
    if (!name && f.folder) continue
    if (name === manifestName && !f.folder) {
      if (manifest || f.size > 12 * 1024 * 1024) throw Error('Invalid backup manifest.')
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
    const blob = f.folder ? new Blob() : await f.read()
    if (blob.size !== f.size) throw Error('Corrupt or truncated content in ' + path)
    hashes.set(path, await sha(blob))
    let text = ''
    if (kind === 'note' || kind === 'canvas') {
      try {
        text = decode(new Uint8Array(await blob.arrayBuffer()))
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
      data: kind === 'asset' ? blob : undefined,
    })
  }
  checkTree(report.items.map((i) => i.file))
  if (manifest) {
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
export async function readZip(blob: Blob, options: Transfer = {}) {
  if (blob.size > maxSize) throw Error('ZIP exceeds the 512 MiB browser import limit.')
  const reader = new ZipReader(new BlobReader(blob), { useWebWorkers: false, strictness: 'strict' })
  try {
    const files: Candidate[] = []
    for await (const e of reader.getEntriesGenerator()) {
      if (e.symlink || e.encrypted)
        throw Error('Remove symbolic links and encrypted entries before importing.')
      if (files.length >= maxCount) throw Error('Too many archive entries.')
      files.push({
        name: e.filename,
        size: e.uncompressedSize,
        folder: e.directory,
        modified: e.lastModDate?.getTime(),
        read: async () => {
          if (e.directory) return new Blob()
          return e.getData(new BlobWriter(), {
            checkSignature: true,
            checkOverlappingEntry: true,
            signal: options.signal,
          })
        },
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
    })),
    options,
    true,
  )
}
export async function exportZip(db: Library, vault: string, folder = '', options: Transfer = {}) {
  const bundle = await db.transaction('r', db.vaults, db.files, db.blobs, async () => {
    const v = await db.vault(vault)
    const entries = (await db.entries(vault)).filter((f) => !f.deleted && inside(f.path, folder))
    const files: { entry: Entry; data: Blob }[] = []
    if (entries.some((f) => f.deferred))
      throw Error(
        'Download online-only attachments from Sync activity before exporting or copying this vault.',
      )
    for (const entry of entries)
      files.push({
        entry,
        data: entry.blob ? await db.blob(vault, entry.blob) : new Blob([entry.text]),
      })
    return { files, settings: portable(v, entries, !folder) }
  })
  const archive = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  const manifest: Manifest = { version: 1, settings: bundle.settings, files: [] }
  let done = 0
  for (const { entry: f, data } of bundle.files) {
    options.signal?.throwIfAborted()
    if (data.size > perFile)
      throw Error('File exceeds verified export limit. Download ' + f.path + ' separately.')
    options.progress?.(++done, bundle.files.length)
    await archive.add(f.path, f.kind === 'folder' ? undefined : new BlobReader(data), {
      directory: f.kind === 'folder',
      lastModDate: new Date(f.edited),
      signal: options.signal,
    })
    manifest.files.push({
      path: f.path,
      sha256: await sha(data),
      favourite: f.favourite,
      pinned: f.pinned,
    })
  }
  await archive.add(manifestName, new BlobReader(new Blob([JSON.stringify(manifest)])))
  const blob = await archive.close()
  if (!(await readZip(blob, { signal: options.signal })).verified)
    throw Error('Export verification failed.')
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
