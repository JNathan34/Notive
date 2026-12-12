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

// Two independent IndexedDB databases share exactly one temporary OPFS folder.
// The synthetic test accepts an explicit preflight after checking that the
// proposed work contains only the single expected test note.
export async function twoReplicaExercise() {
  const sandbox = await navigator.storage.getDirectory()
  const tag = 'folio-pair-' + id()
  const root = await sandbox.getDirectoryHandle(tag, { create: true })
  const a = new Library(tag + '-a'),
    b = new Library(tag + '-b')
  const passed: string[] = []
  const check = (condition: unknown, label: string) => {
    if (!condition) throw Error('Failed ' + label)
    passed.push(label)
  }
  const path = 'Field.md'
  const disk = async () => await (await (await root.getFileHandle(path)).getFile()).text()
  try {
    const bind = async (db: Library) => {
      const vault = await bindFolder(db, 'Field book', root)
      const provider = new DirectoryProvider(db, vault.connection!.root)
      const engine = new SyncEngine(db, vault.id, provider)
      async function note() {
        const file = await db.find(vault.id, path)
        if (!file || file.deleted) throw Error('Expected the shared test file.')
        return file
      }
      async function exchange() {
        const plan = await engine.run({ manual: true })
        if (!plan) throw Error('Missing the test plan.')
        if (plan.warning) {
          if (plan.jobs.length !== 1 || plan.jobs[0].file?.path !== path || !plan.jobs[0].remote)
            throw Error('Unexpected plan. Refusing approval.')
          const applied = await engine.run({ approve: plan.fingerprint })
          if (applied?.fingerprint !== plan.fingerprint) throw Error('Stale plan')
        }
      }
      return { vault, engine, note, exchange }
    }
    const x = await bind(a),
      y = await bind(b)
    const start = 'first\r\n\r\nmiddle\r\n\r\nlast\r\n'
    await a.create(x.vault.id, path, 'note', start)
    await x.exchange()
    await y.exchange()
    check((await y.note()).text === start && (await disk()) === start, 'initial CRLF copy')
    await a.edit(await x.note(), start.replace('first', 'A'))
    await b.edit(await y.note(), start.replace('last', 'B'))
    a.close()
    b.close()
    await a.open()
    await b.open()
    check(
      (await a.dirty.count()) === 1 && (await b.dirty.count()) === 1,
      'both edit queues survive reopen',
    )
    await x.exchange()
    const both = start.replace('first', 'A').replace('last', 'B')
    await y.exchange()
    await x.exchange()
    check(
      (await x.note()).text === both && (await y.note()).text === both && (await disk()) === both,
      'disjoint offline edits converge',
    )
    await a.edit(await x.note(), 'First decision')
    await b.edit(await y.note(), 'Second decision')
    await x.exchange()
    await y.exchange()
    const [review] = await b.conflicts.toArray()
    check(
      review?.text === 'First decision' &&
        (await y.note()).text === 'Second decision' &&
        (await disk()) === 'First decision',
      'competing paragraph retained',
    )
    b.close()
    await b.open()
    const pending = await b.conflicts.get(review.id)
    if (!pending) throw Error('Lost the review after reopening.')
    const decision = 'First decision\r\nSecond decision'
    await y.engine.resolve(pending, 'merge', decision)
    await y.exchange()
    await x.exchange()
    check(
      (await disk()) === decision &&
        (await x.note()).text === decision &&
        (await y.note()).text === decision,
      'resolution survives reopen and propagates',
    )
    const history = await b.versions(y.vault.id, pending.id)
    check(
      ['First decision', 'Second decision'].every((value) =>
        history.some((h) => h.entry.text === value),
      ),
      'both originals available in history',
    )
    check(
      !(await b.conflicts.count()) && !(await a.dirty.count()) && !(await b.dirty.count()),
      'clean convergence',
    )
    const left = await a.edit(await x.note(), 'one more change')
    const initialPlan = await x.engine.run({ dry: true })
    await b.edit(await y.note(), 'concurrent edit')
    await y.exchange()
    const stale = await x.engine.run({ approve: initialPlan!.fingerprint })
    check(
      stale?.warning &&
        stale.fingerprint !== initialPlan!.fingerprint &&
        (await disk()) === 'concurrent edit' &&
        (await x.note()).rev === left.rev,
      'stale approval cannot overwrite competing changes',
    )
    return passed
  } finally {
    await Promise.all([a.delete(), b.delete()])
    await sandbox.removeEntry(tag, { recursive: true })
  }
}

// OPFS does not expose a timestamp setter. Align the disposable cache's
// timestamp with the replacement to simulate an external tool preserving it.
export async function sameMetadataExercise() {
  const sandbox = await navigator.storage.getDirectory()
  const tag = 'folio-timestamps-' + id()
  const root = await sandbox.getDirectoryHandle(tag, { create: true })
  const db = new Library(tag)
  const checks: string[] = []
  function check(ok: unknown, name: string) {
    if (!ok) throw Error('Failed ' + name)
    checks.push(name)
  }
  async function write(path: string, body: string) {
    const handle = await root.getFileHandle(path, { create: true })
    const stream = await handle.createWritable()
    await stream.write(body)
    await stream.close()
    return handle.getFile()
  }
  try {
    for (let i = 0; i < 66; i++) await write('Page ' + i + '.md', 'old')
    const v = await bindFolder(db, 'Shelf', root)
    const p = new DirectoryProvider(db, v.connection!.root)
    const engine = new SyncEngine(db, v.id, p)
    await engine.run()
    const rows = await db.directoryFiles.toArray()
    const reflect = async (i: number, text: string) => {
      const row = rows[i]
      const file = await write(row.path, text)
      if (file.size !== row.size) throw Error('File length changed')
      await db.directoryFiles.update(row.id, { modified: file.lastModified })
      return row.path
    }
    const manual = await reflect(57, 'new')
    const preview = await engine.run({ dry: true })
    check(
      preview?.jobs.length === 1 &&
        preview.jobs[0].remote?.path === manual &&
        (await db.find(v.id, manual))?.text === 'old',
      'preview finds same-size edit without changing the note',
    )
    await engine.run({ manual: true })
    check((await db.find(v.id, manual))?.text === 'new', 'manual content verification updates the note')
    const rotating = await reflect(12, 'two')
    for (let i = 0; i < 3; i++) await engine.run()
    check(
      (await db.find(v.id, rotating))?.text === 'two',
      'automatic sampling finds a change across a complete rotation',
    )
    const conflict = await reflect(21, 'ext')
    const prior = (await db.directoryFiles.get(rows[21].id))!
    let refused = false
    try {
      await p.write(conflict, new Blob(['app']), prior)
    } catch {
      refused = true
    }
    check(
      refused && (await (await (await root.getFileHandle(conflict)).getFile()).text()) === 'ext',
      'stale cached revision cannot overwrite matching metadata',
    )
    await engine.run()
    check(
      (await db.find(v.id, conflict))?.text === 'ext',
      'a failed revision check forces a content refresh',
    )
    const ctl = new AbortController()
    ctl.abort()
    let stopped = false
    try {
      await p.list(undefined, { signal: ctl.signal, verifyContents: true })
    } catch (e) {
      stopped = e instanceof DOMException && e.name === 'AbortError'
    }
    check(stopped && (await db.dirty.count()) === 0, 'cancelled scan cannot become an empty listing')
    return checks
  } finally {
    await db.delete()
    await sandbox.removeEntry(tag, { recursive: true })
  }
}
