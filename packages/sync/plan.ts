import type { Ancestor, Entry, RemoteFile } from '../types/index.ts'
import { fold, foldersOf } from '../security/paths.ts'
import { sha } from '../core/bytes.ts'
import type { Listing } from '../providers/index.ts'
import { validateListing } from '../providers/index.ts'

export interface Job {
  kind: 'compare' | 'pull' | 'push' | 'delete' | 'missing' | 'mkdir' | 'keepFolder' | 'downloadFolder'
  directory?: string
  file?: Entry
  base?: Ancestor
  remote?: RemoteFile
}
export interface Plan {
  jobs: Job[]
  summary: string[]
  warning?: string
  fingerprint: string
  cursor?: string
}
export async function planSync(
  files: Entry[],
  bases: Ancestor[],
  dirty: Set<string>,
  listing: Listing,
  seenFolders: string[] = [],
): Promise<Plan> {
  validateListing(listing)
  const tombstones = new Set(listing.removed)
  const remote = new Map<string, RemoteFile>()
  if (listing.incremental)
    for (const b of bases) if (!tombstones.has(b.remote.id)) remote.set(b.remote.id, b.remote)
  for (const f of listing.files) remote.set(f.id, f)
  validateListing({ complete: true, files: [...remote.values()], removed: [] })
  const remoteCount = remote.size
  const byPath = new Map([...remote.values()].map((f) => [fold(f.path), f]))
  const byId = new Map(files.map((f) => [f.id, f])),
    tracked = new Set(bases.map((b) => b.id))
  const jobs: Job[] = []
  const knownFolders = new Set(seenFolders)
  const paths = new Set(files.map((f) => fold(f.path)))
  const parents = new Set([...remote.values()].flatMap((r) => foldersOf(r.path)))
  const listed = new Set(listing.folders ?? [])
  for (const f of files)
    if (f.kind === 'folder' && dirty.has(f.id))
      jobs.push({ kind: f.deleted || listed.has(f.path) ? 'keepFolder' : 'mkdir', file: f })
  for (const directory of listed)
    if (!knownFolders.has(directory) && !paths.has(fold(directory)) && !parents.has(directory))
      jobs.push({ kind: 'downloadFolder', directory })
  let destructive = 0,
    unexplained = 0
  for (const base of bases) {
    const file = byId.get(base.id)
    if (!file) throw Error('A local record is missing. Restore it before syncing.')
    const r = remote.get(base.remote.id)
    if (!r) {
      if (byPath.has(fold(base.remote.path)))
        throw Error(
          'A remote file was replaced with a different identity. Inspect the primary folder and export a recovery copy.',
        )
      if (!tombstones.has(base.remote.id) && !file.deleted) unexplained++
      destructive++
      jobs.push({ kind: 'missing', file, base })
      continue
    }
    remote.delete(r.id)
    const changed = r.rev !== base.remote.rev || r.path !== base.remote.path
    if (changed || file.deleted) destructive++
    if (changed || file.deleted || dirty.has(file.id))
      jobs.push({ kind: file.deleted && !changed ? 'delete' : 'compare', file, base, remote: r })
  }
  for (const file of files) {
    if (file.kind === 'folder' || tracked.has(file.id) || !dirty.has(file.id)) continue
    const possible = byPath.get(fold(file.path))
    const r = possible && remote.get(possible.id)
    if (possible && !r)
      throw Error('A different file holds the requested path. Rename the local copy to continue.')
    if (r) {
      jobs.push({ kind: 'compare', file, remote: r })
      remote.delete(r.id)
    } else jobs.push({ kind: file.deleted ? 'missing' : 'push', file })
  }
  for (const r of remote.values()) jobs.push({ kind: 'pull', remote: r })
  const summary = jobs.map((j) => {
    const { kind, file, base, remote, directory } = j
    const path = file?.path ?? remote?.path ?? directory
    if (kind === 'compare' && base && remote && file) {
      const localMove = file.path !== base.remote.path
      const remoteMove = remote.path !== base.remote.path
      if (file.deleted) return 'Compare remote changes with deletion · ' + path
      if (localMove && remoteMove && file.path !== remote.path)
        return 'Compare two moves · ' + file.path + ' ↔ ' + remote.path
      if (localMove) return 'Move on storage · ' + base.remote.path + ' → ' + file.path
      if (remoteMove) return 'Move on this device · ' + file.path + ' → ' + remote.path
      if (remote.rev === base.remote.rev) return 'Save local changes · ' + path
      if (!dirty.has(file.id)) return 'Download changes · ' + path
    }
    return (
      {
        mkdir: 'Create folder on storage',
        keepFolder: 'Keep folder on storage',
        downloadFolder: 'Create local folder',
        pull: 'Download',
        push: 'Upload',
        delete: 'Move to storage trash',
        compare: 'Compare both versions',
        missing: 'Review missing item',
      }[kind] +
      ' · ' +
      path
    )
  })
  const empty = bases.length > 0 && !remoteCount && bases.some((b) => !byId.get(b.id)?.deleted)
  const mass =
    destructive >= 50 || (destructive >= 5 && destructive / Math.max(bases.length, 1) >= 0.25)
  const warning = empty
    ? 'The remote directory is unexpectedly empty. Check account permissions and the vault folder before accepting any deletions.'
    : unexplained
      ? 'Some files are missing without deletion records. Verify that you still have access before continuing.'
      : mass
        ? 'An unusually large number of files changed or disappeared. Review the proposed changes.'
        : undefined
  const fingerprint = await sha(
    JSON.stringify(
      jobs
        .map((j) => [
          j.kind,
          j.directory,
          j.file?.id,
          j.file?.rev,
          j.base?.remote.rev,
          j.remote?.id,
          j.remote?.rev,
          j.remote?.path,
        ])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    ),
  )
  return { jobs, summary, warning, fingerprint, cursor: listing.cursor }
}
