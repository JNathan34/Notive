import { validateListing, verifiedRead, type Provider } from '../providers/index.ts'
import { restorePortable } from '../storage/portable.ts'
import { created, type Library } from '../storage/db.ts'
import { exportZip, readZip, type Transfer } from '../storage/archive.ts'
import { fold } from '../security/paths.ts'
import { sha } from '../core/bytes.ts'
import type { Ancestor, Entry, RemoteFile, Vault } from '../types/index.ts'

async function scan(v: Vault, p: Provider) {
  if (
    !v.connection ||
    (p.matches && !p.matches(v.connection)) ||
    (await p.health()).account !== v.connection.account
  )
    throw Error('Reconnect the destination account.')
  const result = await p.list(undefined, { verifyContents: true })
  if (result.incremental) throw Error('A complete destination listing is required.')
  validateListing(result)
  return result
}
const binding = (vault: Vault) => JSON.stringify(vault.connection ?? null)
async function checkOriginal(db: Library, copy: NonNullable<Vault['migration']>) {
  const source = await db.vault(copy.source)
  if (
    (await db.updates.get(copy.source))?.version !== copy.sourceVersion ||
    binding(source) !== copy.sourceBinding ||
    source.migration ||
    (await db.conflicts.where('vault').equals(copy.source).count()) ||
    (await db.dirty.where('vault').equals(copy.source).count())
  )
    throw Error(
      'The original vault changed or still has pending edits. Keep this snapshot as a local copy and restart with a new destination.',
    )
}
function checkFolders(entries: Entry[], remote: string[] | undefined, partial = false) {
  const names = new Set(entries.filter((f) => f.kind === 'folder' && !f.deleted).map((f) => f.path))
  if (!remote || remote.some((path) => !names.has(path)) || (!partial && names.size !== remote.length))
    throw Error(
      'Destination folders changed or could not be verified. Inspect the copy before continuing.',
    )
}
const assertSame = (current: Vault, prior: Vault) => {
  if (
    JSON.stringify(current.connection) !== JSON.stringify(prior.connection) ||
    current.migration?.started !== prior.migration?.started
  )
    throw Error('The storage location changed. Reopen the review.')
}
export async function stageCopy(
  db: Library,
  sourceId: string,
  targetId: string,
  p: Provider,
  options: Transfer = {},
) {
  if (sourceId === targetId) throw Error('Choose a different vault.')
  const source = await db.vault(sourceId),
    target = await db.vault(targetId)
  if (source.migration || target.migration || !target.connection)
    throw Error('Choose an empty connected vault.')
  const same = source.connection
  if (
    same &&
    same.root === target.connection.root &&
    same.account === target.connection.account &&
    same.provider === target.connection.provider
  )
    throw Error('Both devices point to the same folder.')
  const destination = await scan(target, p)
  if (destination.files.length || destination.folders?.length !== 0)
    throw Error('The destination must be empty, including folders. Select a newly created vault.')
  const sourceVersion = (await db.updates.get(sourceId))?.version
  const sourceBinding = binding(source)
  const zip = await exportZip(db, source.id, '', options)
  const report = await readZip(zip, options)
  if (!report.verified || report.skipped.length) throw Error('Could not verify the source snapshot.')
  const count = report.items.filter((i) => i.file.kind !== 'folder').length
  if (!count) throw Error('The source has no files to transfer.')
  const migration = {
    source: sourceId,
    sourceBinding,
    sourceVersion,
    name: source.name,
    started: Date.now(),
    count,
  }
  await db.transaction('rw', db.tables, async () => {
    options.signal?.throwIfAborted()
    const current = await db.vault(targetId)
    assertSame(current, target)
    if (
      (await db.files.where('vault').equals(targetId).count()) ||
      (await db.bases.where('vault').equals(targetId).count()) ||
      (await db.dirty.where('vault').equals(targetId).count())
    )
      throw Error('The destination is in use. Choose a fresh vault.')
    await checkOriginal(db, migration)
    const writes = report.items.map((i) => created(target.id, i.file, i.data))
    const imported = await db.commit(target.id, writes, 'Verified migration snapshot', 'remote')
    await db.vaults.put({
      ...restorePortable(target, imported, report.settings),
      migration,
    })
    await db.statuses.put({
      vault: targetId,
      paused: true,
      state: 'paused',
      problem: 'Verify the destination before activation.',
    })
  })
  return db.vault(targetId)
}
export async function verifyCopy(db: Library, targetId: string, p: Provider, options: Transfer = {}) {
  const v = await db.vault(targetId)
  if (!v.migration) throw Error('No migration in progress.')
  await checkOriginal(db, v.migration)
  const { files, folders } = await scan(v, p),
    entries = await db.entries(targetId)
  checkFolders(entries, folders, true)
  const local = entries.filter((f) => f.kind !== 'folder' && !f.deleted)
  const names = new Set(local.map((f) => f.path))
  if (local.length !== v.migration.count || files.some((f) => !names.has(f.path)))
    throw Error('The destination contains unexpected files. Nothing was replaced.')
  const byName = new Map(files.map((f) => [fold(f.path), f]))
  const bases: Ancestor[] = []
  async function beforeWrite() {
    options.signal?.throwIfAborted()
    assertSame(await db.vault(targetId), v)
  }
  const copy = async (item: (typeof local)[number], existing?: RemoteFile) => {
    options.signal?.throwIfAborted()
    const data = item.blob ? await db.blob(targetId, item.blob) : new Blob([item.text])
    const hash = await sha(data)
    await beforeWrite()
    const remote =
      existing ??
      (await p.write(item.path, data, undefined, await sha(targetId + '/' + item.id + '/' + hash), {
        signal: options.signal,
        beforeSend: beforeWrite,
      }))
    if (
      remote.path !== item.path ||
      remote.size !== data.size ||
      (await verifiedRead(p, remote, { signal: options.signal })).hash !== hash
    )
      throw Error(
        'Copy verification failed at ' +
          item.path +
          '. The original vault and local snapshot are intact.',
      )
    bases.push({
      id: item.id,
      vault: targetId,
      remote,
      hash,
      blob: item.blob,
      text: item.blob ? undefined : item.text,
    })
    options.progress?.(bases.length, local.length)
  }
  // Check every pre-existing file before uploading anything during a retry.
  for (const f of local) {
    const existing = byName.get(fold(f.path))
    if (existing) await copy(f, existing)
  }
  if (p.folder)
    for (const f of entries.filter((f) => f.kind === 'folder' && !f.deleted)) {
      await beforeWrite()
      await p.folder(f.path)
    }
  for (const f of local) if (!byName.has(fold(f.path))) await copy(f)
  const final = await scan(v, p)
  checkFolders(entries, final.folders)
  compare(final.files, bases)
  await db.transaction('rw', db.tables, async () => {
    options.signal?.throwIfAborted()
    await checkOriginal(db, v.migration!)
    const current = await db.vault(targetId)
    assertSame(current, v)
    await db.bases.bulkPut(bases)
    await db.vaults.put({ ...current, migration: { ...v.migration!, verified: Date.now() } })
    await db.statuses.put({
      vault: targetId,
      paused: true,
      cursor: final.cursor,
      state: 'paused',
      problem: 'Ready for activation.',
    })
  })
  return bases.length
}
function compare(files: RemoteFile[], bases: Ancestor[]) {
  const matched = new Map(bases.map((b) => [b.remote.id, b.remote]))
  if (
    files.length !== bases.length ||
    files.some((f) => {
      const row = matched.get(f.id)
      return (
        !row ||
        row.rev !== f.rev ||
        row.path !== f.path ||
        row.size !== f.size ||
        (f.hash && f.hash !== row.hash && !!row.hash)
      )
    })
  )
    throw Error('The destination changed after verification. Check it and verify again.')
}
export async function activateCopy(db: Library, targetId: string, p: Provider) {
  const v = await db.vault(targetId)
  if (!v.migration?.verified) throw Error('Verify every destination file first.')
  const latest = await scan(v, p)
  await db.transaction('rw', db.tables, async () => {
    await checkOriginal(db, v.migration!)
    checkFolders(await db.entries(targetId), latest.folders)
    const current = await db.vault(targetId)
    assertSame(current, v)
    const bases = await db.bases.where('vault').equals(targetId).toArray()
    if (bases.length !== v.migration!.count) throw Error('The snapshot is incomplete.')
    compare(latest.files, bases)
    await db.vaults.put({ ...current, migration: undefined })
    await db.statuses.put({
      vault: targetId,
      paused: false,
      last: Date.now(),
      cursor: latest.cursor,
      state: 'idle',
    })
  })
  return db.vault(targetId)
}
export async function keepLocalCopy(db: Library, targetId: string) {
  await db.transaction('rw', db.tables, async () => {
    const v = await db.vault(targetId)
    if (!v.migration) throw Error('This transfer is no longer in progress.')
    await db.detach(targetId)
    await db.vaults.put({ ...v, migration: undefined, connection: undefined })
  })
  return db.vault(targetId)
}
