import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import { Library } from '../packages/storage/db.ts'
import {
  bindNative,
  chooseNative,
  releaseNative,
  NativeProvider,
  type Invoke,
} from '../packages/providers/native.ts'
import { SyncEngine } from '../packages/sync/engine.ts'
import { sha } from '../packages/core/bytes.ts'

// This doubles only the narrow Tauri boundary. It does not test a native filesystem.
async function exercise(
  test: (db: Library, invoke: Invoke, store: Map<string, string>) => Promise<void>,
) {
  const db = new Library('native-test-' + crypto.randomUUID()),
    store = new Map<string, string>()
  let open = false
  const root = 'native:' + (await sha('original'))
  const item = async (path: string) => {
    const content = store.get(path)!
    return { path, modified: 1234567891000, hash: await sha(content), size: new Blob([content]).size }
  }
  const invoke: Invoke = async <T>(
    name: string,
    body?: Record<string, unknown> | Uint8Array,
    options?: { headers: Record<string, string> },
  ) => {
    const user = async (): Promise<unknown> => {
      if (name === 'pick_folder') {
        open = true
        return { id: root, name: 'Vault', parents: [] }
      }
      if (name === 'forget_folder') {
        open = false
        return
      }
      if (!open) throw 'Choose the original folder in Sync activity to resume.'
      if (body instanceof Uint8Array) {
        const h = options!.headers
        expect(h['x-folio-root']).toBe(root)
        expect(h['x-folio-sha']).toBe(await sha(new Blob([new Uint8Array(body)])))
        const path = new TextDecoder().decode(
          Uint8Array.from(h['x-folio-path'].match(/../g)!, (s) => parseInt(s, 16)),
        )
        const prior = store.get(path)
        if (h['x-folio-prior'] !== (prior === undefined ? 'create' : await sha(prior)))
          throw 'Another editor changed this file.'
        store.set(path, new TextDecoder().decode(body))
        return item(path)
      }
      expect(body?.root).toBe(root)
      if (name === 'check_folder') return
      if (name === 'scan_folder')
        return { files: await Promise.all([...store.keys()].map(item)), folders: [], skipped: 0 }
      const path = String(body?.path)
      const content = store.get(path)
      if (content === undefined || (await sha(content)) !== body?.hash)
        throw 'Another editor changed this file.'
      if (name === 'read_entry') return new Blob([content]).arrayBuffer()
      if (name === 'move_entry') {
        const target = String(body?.target)
        store.delete(path)
        store.set(target, content)
        return item(target)
      }
      if (name === 'trash_entry') {
        store.delete(path)
        return
      }
      throw Error('Unknown command')
    }
    return (await user()) as T
  }
  try {
    await test(db, invoke, store)
  } finally {
    await db.delete()
  }
}
it('requires a per-session grant and blocks nested native working copies', () =>
  exercise(async (db, invoke) => {
    const choice = await chooseNative(db, invoke),
      v = await bindNative(db, 'Name', choice)
    expect((await bindNative(db, 'Again', choice)).id).toBe(v.id)
    await expect(
      bindNative(db, 'Child', {
        ...choice,
        id: 'native:' + (await sha('inner')),
        parents: [choice.id],
      }),
    ).rejects.toThrow()
    const p = new NativeProvider(db, choice.id, choice.name, invoke)
    await releaseNative(choice.id, invoke)
    await expect(p.health()).rejects.toThrow()
    await p.allow()
    expect((await p.health()).account).toBe('Vault')
  }))
it('checks native filenames, revisions and byte integrity through the sync engine', () =>
  exercise(async (db, invoke, store) => {
    const choice = await chooseNative(db, invoke),
      v = await bindNative(db, 'Disk', choice)
    const p = new NativeProvider(db, choice.id, choice.name, invoke),
      engine = new SyncEngine(db, v.id, p)
    const f = await db.create(v.id, 'Éclair 旅', 'note', 'first')
    await engine.run()
    expect(store.get(f.path)).toBe('first')
    const prior = (await p.list()).files[0]
    store.set(f.path, 'changed outside')
    await expect(p.write(f.path, new Blob(['bad']), prior)).rejects.toThrow()
    expect(store.get(f.path)).toBe('changed outside')
    await engine.run()
    const changed = (await db.find(v.id, f.path))!
    expect(changed.text).toBe('changed outside')
    await db.edit(changed, 'approved')
    const plan = await engine.run()
    expect(store.get(f.path)).toBe('changed outside')
    await engine.run({ approve: plan!.fingerprint })
    expect(store.get(f.path)).toBe('approved')
    await db.move(v.id, new Map([[f.id, 'Next.md']]))
    await engine.run({ approve: (await engine.run())!.fingerprint })
    expect((await p.list()).files[0].id).toBe(prior.id)
    expect(store.get('Next.md')).toBe('approved')
    await db.trash([(await db.find(v.id, 'Next.md'))!])
    await engine.run({ approve: (await engine.run())!.fingerprint })
    expect(store.size).toBe(0)
    expect(await db.dirty.count()).toBe(0)
    await expect(p.write('../invalid', new Blob())).rejects.toThrow()
  }))
