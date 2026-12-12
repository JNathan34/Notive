import { it, expect } from 'vitest'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { FileVault } from '../packages/storage/files.ts'
import { TestDisk } from '../packages/testing/disk.ts'
import { bytes } from '../packages/core/bytes.ts'
import { Registry } from '../packages/storage/registry.ts'
it('migrates SQLite once, guards against newer formats and checks revision guards', async () => {
  const db = openRegistry(':memory:'),
    disk = new TestDisk()
  try {
    const other = new Registry(db.sql)
    expect(other.one<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(5)
    const v = new FileVault('vault', 'user', db, disk)
    const a = await v.write('A.md', new Blob(['a']), undefined, 'one')
    const same = await v.write('A.md', new Blob(['a']), undefined, 'one')
    expect(a.rev).toBe(same.rev)
    await expect(v.write('A.md', new Blob(['b']), undefined, 'one')).rejects.toThrow()
    const b = await v.write('A.md', new Blob(['b']), a, 'two')
    await expect(v.write('A.md', new Blob(['c']), a, 'three')).rejects.toThrow()
    expect(await (await v.read(b)).text()).toBe('b')
    const [h] = await v.history(b)
    expect(await (await v.version(b.id, h.id)).blob.text()).toBe('a')
    db.sql.exec('PRAGMA user_version=100')
    expect(() => new Registry(db.sql)).toThrow()
  } finally {
    db.close()
  }
})
it('recovers journaled file replacement before or after simulated power loss', async () => {
  const db = openRegistry(':memory:'),
    disk = new TestDisk()
  const vault = () => new FileVault('test', 'owner', db, disk)
  try {
    const initial = await vault().write('A.md', new Blob(['start']), undefined, 'one')
    disk.crash = 'before'
    await expect(vault().write('A.md', new Blob(['first attempt']), initial, 'two')).rejects.toThrow()
    disk.crash = undefined
    expect((await vault().list()).files[0].rev).toBe(initial.rev)
    disk.crash = 'after'
    const data = new Blob(['second attempt'])
    await expect(vault().write('A.md', data, initial, 'three')).rejects.toThrow()
    disk.crash = undefined
    const updated = await vault().write('A.md', data, initial, 'three')
    expect(await (await vault().read(updated)).text()).toBe('second attempt')
    disk.crash = 'move'
    await expect(vault().move(updated, 'B.md', 'four')).rejects.toThrow()
    disk.crash = undefined
    const moved = await vault().move(updated, 'B.md', 'four')
    expect(moved.id).toBe(initial.id)
    disk.crash = 'delete'
    await expect(vault().trash(moved, 'five')).rejects.toThrow()
    disk.crash = undefined
    expect((await vault().list()).removed).toEqual([initial.id])
    const history = await vault().history(moved)
    expect(history.length).toBeGreaterThan(1)
    expect(db.all('SELECT * FROM intents')).toHaveLength(0)
  } finally {
    db.close()
  }
})
it('does not overwrite external changes and distinguishes unexplained removal', async () => {
  const db = openRegistry(':memory:'),
    disk = new TestDisk()
  try {
    const v = new FileVault('test', 'owner', db, disk)
    const original = await v.write('A.md', new Blob(['initial']), undefined, 'create')
    await disk.install('A.md', bytes('modified in another program'))
    await expect(v.write('A.md', new Blob(['stale']), original, 'edit')).rejects.toThrow()
    const next = (await v.list()).files[0]
    expect(next.id).toBe(original.id)
    expect(next.rev === original.rev).toBe(false)
    await disk.move('A.md', 'B.md')
    expect((await v.list()).files[0].id).toBe(original.id)
    await disk.remove('B.md')
    const empty = await v.list()
    expect(empty.files).toHaveLength(0)
    expect(empty.removed).toHaveLength(0)
  } finally {
    db.close()
  }
})
it('cannot use revisions or operation receipts across vaults', async () => {
  const db = openRegistry(':memory:')
  try {
    const a = new FileVault('A', 'owner', db, new TestDisk()),
      b = new FileVault('B', 'owner', db, new TestDisk())
    const f = await a.write('A.md', new Blob(['secret']), undefined, 'one')
    await a.trash(f, 'two')
    const [h] = await a.history(f)
    await expect(b.version(f.id, h.id)).rejects.toThrow()
    expect((await b.list()).files).toHaveLength(0)
    await expect(b.read(f)).rejects.toThrow()
  } finally {
    db.close()
  }
})
