import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import { Library } from '../packages/storage/db.ts'
import { MemoryProvider } from '../packages/testing/provider.ts'
import { stageCopy, activateCopy, verifyCopy, keepLocalCopy } from '../packages/sync/migrate.ts'
import { SyncEngine } from '../packages/sync/engine.ts'
import { id } from '../packages/core/bytes.ts'

async function setup() {
  const db = new Library('copy-' + id())
  const source = await db.createVault('Original', [
    {
      file: {
        kind: 'note',
        path: 'Journal/Note.md',
        text: '\uFEFF---\r\nfield: 42\r\n---\r\nHello\r\n',
      },
    },
    { file: { kind: 'asset', path: 'photo.png' }, data: new Blob([new Uint8Array([4, 5, 6])]) },
  ])
  const target = await db.createVault('New', [], {
    provider: 'google',
    account: 'owner',
    root: 'new',
    origin: 'https://example.invalid',
  })
  return { db, source, target, p: new MemoryProvider() }
}
it('copies without changing the original and waits for explicit activation after verification', async () => {
  const { db, source, target, p } = await setup()
  try {
    const folder = (await db.find(source.id, 'Journal'))!
    const n = (await db.find(source.id, 'Journal/Note.md'))!
    await db.configure(source.id, { weeklyTemplate: n.id, icons: { [folder.id]: '📘' } })
    await stageCopy(db, source.id, target.id, p)
    await expect(activateCopy(db, target.id, p)).rejects.toThrow()
    const engine = new SyncEngine(db, target.id, p)
    await engine.run()
    expect(p.writes).toBe(0)
    expect(await verifyCopy(db, target.id, p)).toBe(2)
    expect((await db.vault(target.id)).migration?.count).toBe(2)
    await activateCopy(db, target.id, p)
    const active = await db.vault(target.id)
    expect(active.migration).toBeUndefined()
    expect(active.icons[(await db.find(target.id, 'Journal'))!.id]).toBe('📘')
    expect(active.weeklyTemplate).toBe((await db.find(target.id, 'Journal/Note.md'))!.id)
    const original = (await db.find(source.id, 'Journal/Note.md'))!
    expect((await db.find(target.id, original.path))?.text).toBe(original.text)
    expect((await db.vault(source.id)).connection).toBeUndefined()
    await engine.run()
    expect(p.writes).toBe(2)
  } finally {
    await db.delete()
  }
})
it('refuses existing files, resumes an interrupted transfer and detects new remote edits before activation', async () => {
  const { db, source, target, p } = await setup()
  try {
    const one = await p.write('Other.md', new Blob(['external']))
    await expect(stageCopy(db, source.id, target.id, p)).rejects.toThrow()
    await p.trash(one)
    await stageCopy(db, source.id, target.id, p)
    p.interrupt = 'response'
    await expect(verifyCopy(db, target.id, p)).rejects.toThrow()
    p.interrupt = undefined
    await verifyCopy(db, target.id, p)
    const remote = (await p.list()).files[0]
    await p.write(remote.path, new Blob(['other revision']), remote)
    await expect(activateCopy(db, target.id, p)).rejects.toThrow()
    await expect(verifyCopy(db, target.id, p)).rejects.toThrow()
    const local = await keepLocalCopy(db, target.id)
    expect(local.connection).toBeUndefined()
    expect((await db.find(target.id, 'Journal/Note.md'))?.text).toContain('Hello')
    expect((await p.list()).files).toHaveLength(2)
  } finally {
    await db.delete()
  }
})

it('checks the destination binding, rejects occupied folders and compares empty folders on activation', async () => {
  const { db, source, target, p } = await setup()
  try {
    await db.create(source.id, 'Empty folder', 'folder')
    await p.folder('Unrelated')
    await expect(stageCopy(db, source.id, target.id, p)).rejects.toThrow()
    p.folders.clear()
    await expect(
      stageCopy(db, source.id, target.id, Object.assign(p, { matches: () => false })),
    ).rejects.toThrow()
    Object.assign(p, { matches: () => true })
    await stageCopy(db, source.id, target.id, p)
    await p.folder('External')
    await expect(verifyCopy(db, target.id, p)).rejects.toThrow()
    expect(p.writes).toBe(0)
    p.folders.clear()
    await verifyCopy(db, target.id, p)
    p.folders.delete('Empty folder')
    await expect(activateCopy(db, target.id, p)).rejects.toThrow()
    expect((await db.vault(target.id)).migration).toBeDefined()
  } finally {
    await db.delete()
  }
})
it('keeps the new copy paused if the original changes during verification or before activation', async () => {
  const { db, source, target, p } = await setup()
  try {
    await stageCopy(db, source.id, target.id, p)
    await verifyCopy(db, target.id, p)
    await db.edit((await db.find(source.id, 'Journal/Note.md'))!, 'After the snapshot')
    await expect(activateCopy(db, target.id, p)).rejects.toThrow(/original/i)
    await expect(verifyCopy(db, target.id, p)).rejects.toThrow(/original/i)
    expect((await db.statuses.get(target.id))?.paused).toBe(true)
    await keepLocalCopy(db, target.id)
    expect((await db.find(source.id, 'Journal/Note.md'))!.text).toBe('After the snapshot')
    expect((await db.find(target.id, 'Journal/Note.md'))!.text).toContain('Hello')
  } finally {
    await db.delete()
  }
})
