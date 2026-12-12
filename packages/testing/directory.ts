// Chromium test utility. Use only the disposable, origin-private directory returned here.
import { id } from '../core/bytes.ts'
import { Library } from '../storage/db.ts'
import { DirectoryProvider, bindFolder, scanFolder } from '../providers/directory.ts'
import { SyncEngine } from '../sync/engine.ts'

export async function browserFolderExercise() {
  const sandbox = await navigator.storage.getDirectory()
  const tag = 'folio-qa-' + id()
  const root = await sandbox.getDirectoryHandle(tag, { create: true })
  const db = new Library(tag)
  const results: string[] = []
  function check(condition: unknown, name: string) {
    if (!condition) throw Error('Unexpected result at ' + name)
    results.push(name)
  }
  async function put(parent: FileSystemDirectoryHandle, path: string, body: string) {
    const file = await parent.getFileHandle(path, { create: true })
    const writer = await file.createWritable()
    await writer.write(body)
    await writer.close()
  }
  const read = async (path: string) => await (await (await root.getFileHandle(path)).getFile()).text()
  try {
    await put(root, 'First.md', 'original')
    const plugin = await root.getDirectoryHandle('.obsidian', { create: true })
    await put(plugin, 'plugin.js', 'throw Error("do not run")')
    await root.getDirectoryHandle('Empty', { create: true })
    const seen = await scanFolder(root)
    check(seen.entries.length === 1 && seen.skipped.length === 1, 'excluded plugin tree')
    const v = await bindFolder(db, 'Disk', root)
    check((await bindFolder(db, 'Again', root)).id === v.id, 'deduplication')
    const nested = await root.getDirectoryHandle('Empty')
    let denied = false
    try {
      await bindFolder(db, 'Nested', nested)
    } catch {
      denied = true
    }
    check(denied, 'no overlapping primaries')
    const key = v.connection!.root
    db.close()
    await db.open()
    const p = new DirectoryProvider(db, key)
    const engine = new SyncEngine(db, v.id, p)
    await engine.run()
    const f = (await db.find(v.id, 'First.md'))!
    check(f.text === 'original', 'initial read after database reopen')
    check((await db.find(v.id, 'Empty'))?.kind === 'folder', 'empty remote directory appears')
    await db.create(v.id, 'Other', 'folder')
    await engine.run()
    check(
      (await root.getDirectoryHandle('Other')).kind === 'directory',
      'empty local folder created on disk',
    )
    await db.edit(f, 'edited here')
    const plan = (await engine.run())!
    check(plan.warning && (await read('First.md')) === 'original', 'preflight required')
    await engine.run({ approve: plan.fingerprint })
    check((await read('First.md')) === 'edited here', 'verified browser write')
    await put(root, 'First.md', 'modified outside')
    await engine.run()
    check((await db.find(v.id, 'First.md'))?.text === 'modified outside', 'external change')
    const note = await db.create(v.id, 'New', 'note', '# New')
    await engine.run()
    check((await read('New.md')) === '# New', 'new file on disk')
    await db.move(v.id, new Map([[note.id, 'Renamed.md']]))
    const move = await engine.run()
    await engine.run({ approve: move!.fingerprint })
    check((await read('Renamed.md')) === '# New', 'guarded move')
    await db.trash([(await db.find(v.id, 'Renamed.md'))!])
    const trash = await engine.run()
    await engine.run({ approve: trash!.fingerprint })
    const stash = await (await root.getDirectoryHandle('.vault')).getDirectoryHandle('recovery')
    const copies = await scanFolder(stash)
    const restored = await Promise.all(copies.entries.map((i) => i.file.text()))
    check(
      restored.includes('original') && restored.includes('# New'),
      'recoverable replacement and deletion',
    )
    check((await p.list()).files.length === 1, 'trash excluded from index')
    check((await db.dirty.count()) === 0, 'empty outbox')
    await db.detach(v.id)
    check(
      (await db.directories.count()) === 0 && (await db.directoryFiles.count()) === 0,
      'handle removal',
    )
    return results
  } finally {
    await db.delete()
    await sandbox.removeEntry(tag, { recursive: true })
  }
}
