import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import { Library } from '../packages/storage/db.ts'
import { exportZip } from '../packages/storage/archive.ts'
import { SyncEngine } from '../packages/sync/engine.ts'
import { HttpProvider, serverCapabilities } from '../packages/providers/index.ts'
import { MemoryProvider } from '../packages/testing/provider.ts'
import { mergeText, retryDelay, selectSections } from '../packages/sync/merge.ts'
import type { Vault } from '../packages/types/index.ts'
import { sha } from '../packages/core/bytes.ts'
import { planSync } from '../packages/sync/plan.ts'
import { makeEntry } from '../packages/storage/db.ts'

interface Device {
  db: Library
  v: Vault
  engine: SyncEngine
}
const device = async (p: MemoryProvider): Promise<Device> => {
  const db = new Library('device-' + crypto.randomUUID())
  const v = await db.createVault('A', [], {
    provider: 'server',
    account: 'owner',
    root: 'test',
    origin: 'https://example.invalid',
  })
  return { db, v, engine: new SyncEngine(db, v.id, p) }
}
async function pair(fn: (a: Device, b: Device, p: MemoryProvider) => Promise<void>, seed = true) {
  const p = new MemoryProvider(),
    a = await device(p),
    b = await device(p)
  try {
    if (seed) {
      await a.db.create(a.v.id, 'A', 'note', 'first\n\nmiddle\n\nlast')
      await a.engine.run()
      await b.engine.run()
    }
    await fn(a, b, p)
  } finally {
    await a.db.delete()
    await b.db.delete()
  }
}
const note = async (d: Device, path = 'A.md') => (await d.db.find(d.v.id, path))!
const run = (d: Device) => d.engine.run({ manual: true })

it('combines independent offline edits from two devices', () =>
  pair(async (a, b, p) => {
    await a.db.edit(await note(a), 'A\n\nmiddle\n\nlast')
    await b.db.edit(await note(b), 'first\n\nmiddle\n\nB')
    await run(a)
    await run(b)
    await run(a)
    expect((await note(a)).text).toBe('A\n\nmiddle\n\nB')
    expect((await note(b)).text).toBe((await note(a)).text)
    expect(await b.db.dirty.count()).toBe(0)
    const n = p.writes
    await run(a)
    expect(p.writes).toBe(n)
  }))
it('keeps overlapping changes for review and restores the other version from history', () =>
  pair(async (a, b) => {
    await a.db.edit(await note(a), 'my edit')
    await b.db.edit(await note(b), 'their edit')
    await run(a)
    await run(b)
    const [c] = await b.db.conflicts.toArray()
    expect(c.text).toBe('my edit')
    expect((await note(b)).text).toBe('their edit')
    await b.engine.resolve(c, 'merge', 'both edits')
    await run(b)
    await run(a)
    expect((await note(a)).text).toBe('both edits')
    expect((await b.db.versions(b.v.id, c.id)).some((h) => h.entry.text === 'my edit')).toBe(true)
  }))
it('survives failed uploads, lost replies and application restart', () =>
  pair(async (a, _b, p) => {
    const f = await a.db.edit(await note(a), 'unsent')
    p.interrupt = 'upload'
    await expect(run(a)).rejects.toThrow()
    expect((await a.db.dirty.get(f.id))?.rev).toBe(f.rev)
    p.interrupt = 'response'
    await expect(run(a)).rejects.toThrow()
    const name = a.db.name
    a.db.close()
    a.db = new Library(name)
    a.engine = new SyncEngine(a.db, a.v.id, p)
    p.interrupt = undefined
    await run(a)
    expect(await a.db.dirty.count()).toBe(0)
    expect(p.objects.size).toBe(1)
    expect(await a.db.conflicts.count()).toBe(0)
  }))
it('keeps a pending edit through a listing timeout and retries without duplicating the file', () =>
  pair(async (a, b, p) => {
    const draft = await a.db.edit(await note(a), 'local text after a slow response')
    p.interrupt = 'list-timeout'
    const start = Date.now()
    await expect(a.engine.run()).rejects.toMatchObject({ name: 'TimeoutError' })
    const status = await a.db.statuses.get(a.v.id)
    expect(status?.state).toBe('retry')
    expect(status?.retry).toBeGreaterThan(start)
    expect(status?.cursor).toBeUndefined()
    expect((await a.db.dirty.get(draft.id))?.rev).toBe(draft.rev)
    p.interrupt = undefined
    await a.engine.run()
    expect(p.writes).toBe(1)
    await a.db.statuses.update(a.v.id, { retry: Date.now() - 1 })
    await a.engine.run()
    await run(b)
    expect((await note(b)).text).toBe('local text after a slow response')
    expect(p.writes).toBe(2)
    expect(p.objects.size).toBe(1)
    expect(await a.db.dirty.count()).toBe(0)
    expect((await a.db.statuses.get(a.v.id))?.state).toBe('idle')
  }))
it('pauses on empty listings, fails closed on incomplete scans and checks approval freshness', () =>
  pair(async (a, _b, p) => {
    p.interrupt = 'empty'
    const plan = await run(a)
    expect(!!plan?.warning).toBe(true)
    expect((await note(a)).text).toContain('first')
    await a.db.edit(await note(a), 'new')
    await a.engine.run({ approve: plan?.fingerprint })
    expect((await note(a)).text).toBe('new')
    await a.engine.pause(false)
    p.interrupt = 'incomplete'
    await expect(run(a)).rejects.toThrow()
    expect(await a.db.dirty.count()).toBe(1)
  }))
it('keeps pending edits on refresh expiry or a different account', () =>
  pair(async (a, _b, p) => {
    await a.db.edit(await note(a), 'pending')
    p.interrupt = 'auth'
    await expect(run(a)).rejects.toThrow()
    expect((await a.db.statuses.get(a.v.id))?.state).toBe('auth')
    expect(await a.db.dirty.count()).toBe(1)
    await a.engine.pause(false)
    p.interrupt = undefined
    p.account = 'other'
    await expect(run(a)).rejects.toThrow()
    expect(p.writes).toBe(1)
  }))
it('tracks remote rename while local text is edited', () =>
  pair(async (a, b) => {
    await a.db.move(a.v.id, new Map([[(await note(a)).id, 'Work/Renamed.md']]))
    await b.db.edit(await note(b), 'unsent change')
    await run(a)
    await run(b)
    await run(a)
    expect((await note(a, 'Work/Renamed.md')).text).toBe('unsent change')
    expect((await note(b, 'Work/Renamed.md')).text).toBe('unsent change')
  }))
it('honours provider backoff, retries a rejected cursor and deduplicates a lost move response', () =>
  pair(async (a, _b, p) => {
    p.interrupt = 'limit'
    const now = Date.now()
    await expect(run(a)).rejects.toThrow()
    expect((await a.db.statuses.get(a.v.id))!.retry! >= now + 45000).toBe(true)
    expect(retryDelay(9, 500000)).toBe(500000)
    p.interrupt = undefined
    await run(a)
    p.interrupt = 'cursor'
    await run(a)
    await a.db.move(a.v.id, new Map([[(await note(a)).id, 'B.md']]))
    p.interrupt = 'move'
    await expect(run(a)).rejects.toThrow()
    p.interrupt = undefined
    await run(a)
    expect(await a.db.dirty.count()).toBe(0)
    expect(p.objects.size).toBe(1)
    expect((await note(a, 'B.md')).text).toContain('first')
  }))
it('preserves a dirty local edit on remote deletion', () =>
  pair(async (a, b, p) => {
    await a.db.create(a.v.id, 'Keep')
    await run(a)
    await run(b)
    await b.db.edit(await note(b), 'new edit')
    await a.db.trash([await note(a)])
    p.interrupt = 'trash'
    await expect(run(a)).rejects.toThrow()
    p.interrupt = undefined
    await run(a)
    await run(b)
    expect((await note(b)).text).toBe('new edit')
    const [conflict] = await b.db.conflicts.toArray()
    await b.engine.resolve(conflict, 'mine')
    await run(b)
    expect(p.objects.size).toBe(2)
  }))
it('rejects interrupted and corrupted attachment downloads and never advances the base', () =>
  pair(async (a, b, p) => {
    await a.db.create(a.v.id, 'photo.bin', 'asset', '', new Blob(['binary']))
    await run(a)
    p.interrupt = 'download'
    await expect(run(b)).rejects.toThrow()
    p.interrupt = 'corrupt'
    await expect(run(b)).rejects.toThrow()
    expect(await b.db.entries(b.v.id)).toHaveLength(0)
    expect(await b.db.bases.count()).toBe(0)
    await b.engine.pause(false)
    p.interrupt = undefined
    await run(b)
    const f = await note(b, 'photo.bin')
    expect(await sha(await b.db.blob(b.v.id, f.blob!))).toBe(await sha('binary'))
  }, false))
it('creates a separate binary conflict copy', () =>
  pair(async (a, b) => {
    await a.db.create(a.v.id, 'photo.bin', 'asset', '', new Blob(['base']))
    await run(a)
    await run(b)
    for (const d of [a, b]) {
      const f = await note(d, 'photo.bin')
      await d.db.commit(
        d.v.id,
        [{ entry: f, expected: f.rev, data: new Blob([d === a ? 'from A' : 'from B']) }],
        'Replace attachment',
      )
    }
    await run(a)
    await run(b)
    const all = await b.db.entries(b.v.id)
    expect(all.some((f) => f.path.includes('remote conflict'))).toBe(true)
    expect(await b.db.conflicts.count()).toBe(1)
  }, false))
it('dry run is read only and a large replacement batch needs explicit review', () =>
  pair(async (a, b, p) => {
    for (let i = 0; i < 8; i++) await a.db.create(a.v.id, 'note ' + i)
    const preview = await a.engine.run({ dry: true })
    expect(preview?.jobs).toHaveLength(8)
    expect(p.writes).toBe(0)
    await run(a)
    await run(b)
    for (const r of [...p.objects.values()].slice(0, 6)) await p.trash(r.meta)
    const plan = await run(b)
    expect(!!plan?.warning).toBe(true)
    expect((await b.db.entries(b.v.id)).filter((f) => f.deleted)).toHaveLength(0)
    await b.engine.run({ approve: plan?.fingerprint })
    expect((await b.db.entries(b.v.id)).filter((f) => f.deleted)).toHaveLength(6)
  }, false))
it('handles initial collision and refuses duplicate or unsafe remote paths', () =>
  pair(async (a, b) => {
    await a.db.create(a.v.id, 'Draft', 'note', 'a')
    await b.db.create(b.v.id, 'Draft', 'note', 'b')
    await run(a)
    await run(b)
    expect(await b.db.conflicts.count()).toBe(1)
    const meta = { id: 'a', rev: 'r', path: 'X.md', modified: 0, size: 1 }
    const file = makeEntry('test', { path: 'Y.md', kind: 'note' })
    await expect(
      planSync([file], [], new Set(), {
        complete: true,
        files: [meta, { ...meta, id: 'b', path: 'x.md' }],
        removed: [],
      }),
    ).rejects.toThrow()
    await expect(
      planSync([], [], new Set(), {
        complete: true,
        files: [{ ...meta, path: '../foo' }],
        removed: [],
      }),
    ).rejects.toThrow()
  }, false))
it('normalises line endings only while merging, preserving local convention', () => {
  expect(mergeText('a\r\nb\r\nc', 'A\r\nb\r\nc', 'a\nb\nC').text).toBe('A\r\nb\r\nC')
})

it('requires a fresh review and preserves remote bytes before non-atomic updates', () =>
  pair(async (a, _b, p) => {
    p.capabilities.conditional = 'preflight'
    const n = await note(a)
    const prior = p.writes
    const change = await a.db.edit(n, 'intentional update')
    const preview = await run(a)
    expect(preview?.warning).toContain('recovery copy')
    expect(p.writes).toBe(prior)
    await a.db.edit(change, 'newer update')
    const stale = await a.engine.run({ approve: preview!.fingerprint })
    expect(p.writes).toBe(prior)
    await a.engine.run({ approve: stale!.fingerprint })
    expect(p.writes).toBe(prior + 1)
    const versions = await a.db.versions(a.v.id, n.id)
    expect(versions.some((r) => r.reason === 'Before provider write' && r.entry.text === n.text)).toBe(
      true,
    )
  }))
it('rolls back an entire incoming batch on integrity failure and can resume a large initial scan', () =>
  pair(async (a, _b, p) => {
    for (let i = 0; i < 265; i++) await p.write('Project/Note ' + i + '.md', new Blob(['value ' + i]))
    p.interrupt = 'corrupt'
    await expect(run(a)).rejects.toThrow()
    expect(await a.db.bases.count()).toBe(0)
    p.interrupt = undefined
    await a.engine.pause(false)
    await run(a)
    expect(await a.db.bases.count()).toBe(265)
    expect((await note(a, 'Project/Note 264.md')).text).toBe('value 264')
  }, false))

it('gates online-only assets, verifies explicit downloads and never exports a placeholder', () =>
  pair(async (a, b, p) => {
    await a.db.create(a.v.id, 'Manual.pdf', 'asset', '', new Blob(['content']))
    await run(a)
    await b.db.configure(b.v.id, { attachmentMode: 'manual' })
    p.interrupt = 'download'
    await run(b)
    const asset = await note(b, 'Manual.pdf')
    expect(asset.deferred).toBe(true)
    expect(asset.blob).toBeUndefined()
    await expect(exportZip(b.db, b.v.id)).rejects.toThrow()
    await expect(b.db.detach(b.v.id)).rejects.toThrow()
    await expect(b.db.trash([asset])).rejects.toThrow()
    await expect(b.db.duplicate(asset)).rejects.toThrow()
    p.interrupt = 'corrupt'
    await expect(b.engine.download(asset)).rejects.toThrow()
    expect((await note(b, 'Manual.pdf')).deferred).toBe(true)
    p.interrupt = undefined
    const cancel = new AbortController()
    cancel.abort()
    await expect(b.engine.download(asset, { signal: cancel.signal })).rejects.toThrow()
    const cached = await b.engine.download(asset)
    expect(await (await b.db.blob(b.v.id, cached.blob!)).text()).toBe('content')
    expect(await b.db.dirty.count()).toBe(0)
    expect((await exportZip(b.db, b.v.id)).size).toBeGreaterThan(0)
    await b.db.detach(b.v.id)
    expect((await b.db.vault(b.v.id)).connection).toBeUndefined()
  }, false))
it('tracks online-only renames without materialising or sending bytes', () =>
  pair(async (a, b, p) => {
    const f = await a.db.create(a.v.id, 'Paper.pdf', 'asset', '', new Blob(['paper']))
    await a.db.create(a.v.id, 'Keep.md')
    await run(a)
    await b.db.configure(b.v.id, { attachmentMode: 'manual' })
    await run(b)
    await a.db.move(a.v.id, new Map([[f.id, 'Folder/Read.pdf']]))
    await run(a)
    p.interrupt = 'download'
    await run(b)
    expect((await note(b, 'Folder/Read.pdf')).deferred).toBe(true)
    p.interrupt = undefined
    await a.db.trash([await note(a, 'Folder/Read.pdf')])
    await run(a)
    await run(b)
    expect(await note(b, 'Folder/Read.pdf')).toBeUndefined()
    expect(await b.db.dirty.count()).toBe(0)
  }, false))
it('requires review for an incremental cursor that removes every tracked file', () =>
  pair(async (a) => {
    const f = await note(a)
    const base = (await a.db.bases.get(f.id))!
    const plan = await planSync([f], [base], new Set(), {
      complete: true,
      files: [],
      removed: [base.remote.id],
      incremental: true,
      cursor: 'empty',
    })
    expect(plan.warning).toContain('empty')
  }))

it('retains a hand-written merge while another window changes or resolves the conflict', () =>
  pair(async (a, b) => {
    await a.db.edit(await note(a), 'east')
    await b.db.edit(await note(b), 'west')
    await run(a)
    await run(b)
    const [original] = await b.db.conflicts.toArray()
    await b.db.saveMergeDraft(original, 'session-a', 'between')
    await b.db.edit(await note(b), 'north')
    await b.db.saveMergeDraft(original, 'session-a', 'both slopes')
    await expect(b.engine.resolve(original, 'merge', 'stale')).rejects.toThrow()
    const [next] = await b.db.conflicts.toArray()
    await b.engine.resolve(next, 'theirs')
    await b.db.saveMergeDraft(original, 'session-b', 'also a route to the west')
    b.db.close()
    await b.db.open()
    const drafts = (await b.db.versions(b.v.id, original.id)).filter((r) => r.reason === 'Merge draft')
    expect(drafts.map((s) => s.entry.text).sort()).toEqual(['also a route to the west', 'both slopes'])
    expect((await note(b)).text).toBe('east')
    await b.db.restoreVersion(
      await note(b),
      drafts.find((s) => s.entry.text === 'both slopes')!,
    )
    expect((await note(b)).text).toBe('both slopes')
  }))

it('stops after an accepted upload, keeps the operation queued and reconciles it once on resume', () =>
  pair(async (a, b, p) => {
    const asset = await a.db.create(
      a.v.id,
      'field.bin',
      'asset',
      '',
      new Blob([new Uint8Array(500000)]),
    )
    const ctl = new AbortController()
    const phases: string[] = []
    await a.engine.run({
      manual: true,
      signal: ctl.signal,
      progress: (state) => {
        phases.push(state.phase)
        if (state.phase === 'verify') ctl.abort()
      },
    })
    expect(phases).toEqual(['upload', 'verify'])
    expect((await a.db.statuses.get(a.v.id))?.state).toBe('paused')
    expect((await a.db.dirty.get(asset.id))?.rev).toBe(asset.rev)
    expect(p.objects.size).toBe(1)
    await a.engine.pause(false)
    await run(a)
    expect(await a.db.dirty.count()).toBe(0)
    expect(p.writes).toBe(1)
    const stop = new AbortController()
    await b.engine.run({
      manual: true,
      signal: stop.signal,
      progress: (state) => {
        if (state.phase === 'download') stop.abort()
      },
    })
    expect(await b.db.find(b.v.id, 'field.bin')).toBeUndefined()
    expect((await b.db.statuses.get(b.v.id))?.paused).toBe(true)
    await b.engine.pause(false)
    await run(b)
    expect((await note(b, 'field.bin')).size).toBe(500000)
  }, false))

it('keeps a second window’s pause in force when a slow listing returns', () =>
  pair(async (a, _b, p) => {
    const n = await a.db.edit(await note(a), 'wait here')
    const list = p.list.bind(p)
    const window = new SyncEngine(a.db, a.v.id, p)
    p.list = async (cursor) => {
      const response = await list(cursor)
      await window.pause(true)
      return response
    }
    await run(a)
    expect((await a.db.statuses.get(a.v.id))?.paused).toBe(true)
    expect(p.writes).toBe(1)
    expect((await a.db.dirty.get(n.id))?.rev).toBe(n.rev)
    p.list = list
    await window.pause(false)
    await run(a)
    expect(p.writes).toBe(2)
    expect(await a.db.dirty.count()).toBe(0)
  }))

it('discards an obsolete remote result after detaching during a download', () =>
  pair(async (a, b, p) => {
    const before = await note(b)
    await a.db.edit(await note(a), 'on the server')
    await run(a)
    const read = p.read.bind(p)
    p.read = async (file) => {
      const data = await read(file)
      await b.db.detach(b.v.id)
      return data
    }
    await run(b)
    expect((await note(b)).rev).toBe(before.rev)
    expect((await b.db.vault(b.v.id)).connection).toBeUndefined()
    expect(await b.db.bases.count()).toBe(0)
    expect(await b.db.statuses.get(b.v.id)).toBeUndefined()
  }))

it('ignores a late failure after a user has paused and resumed in another window', () =>
  pair(async (a, _b, p) => {
    const window = new SyncEngine(a.db, a.v.id, p)
    const list = p.list.bind(p)
    p.list = async () => {
      await window.pause(true)
      await window.pause(false)
      throw new TypeError('late response')
    }
    await run(a)
    const status = await a.db.statuses.get(a.v.id)
    expect(status?.state).toBe('idle')
    expect(status?.problem).toBeUndefined()
    expect(status?.retry).toBeUndefined()
    p.list = list
    await run(a)
    expect((await a.db.statuses.get(a.v.id))?.state).toBe('idle')
  }))

it('keeps a remote change out of a new connection to the same account and root', () =>
  pair(async (a, b, p) => {
    const before = await note(b)
    await a.db.edit(await note(a), 'new provider contents')
    await run(a)
    const read = p.read.bind(p)
    p.read = async (file) => {
      const data = await read(file)
      await b.db.detach(b.v.id)
      await b.db.attach(b.v.id, b.v.connection!)
      return data
    }
    await run(b)
    expect((await note(b)).rev).toBe(before.rev)
    expect(await b.db.bases.count()).toBe(0)
    expect((await b.db.dirty.get(before.id))?.rev).toBe(before.rev)
    expect(await b.db.statuses.get(b.v.id)).toBeUndefined()
  }))

it('does not publish any remaining chunks if a second tab pauses a staged upload', () =>
  pair(async (a) => {
    const f = await a.db.create(
      a.v.id,
      'sample.bin',
      'asset',
      '',
      new Blob([new Uint8Array(4 * 1024 * 1024 + 1)]),
    )
    const token = crypto.randomUUID()
    const actions: string[] = []
    const peer = new Library(a.db.name)
    const client = new HttpProvider(a.v.connection!, serverCapabilities, async (url) => {
      const route = new URL(url).pathname
      if (route.endsWith('/health'))
        return Response.json({ account: 'owner', capabilities: serverCapabilities })
      if (route.endsWith('/sync/list')) return Response.json({ complete: true, files: [], removed: [] })
      if (route.endsWith('/transfers')) return Response.json({ token, received: [] })
      const action = route.split('/').at(-1)!
      actions.push(action)
      if (action === '0') await new SyncEngine(peer, a.v.id, client).pause()
      if (action === 'finish') throw Error('unexpected completion after pause')
      return Response.json({ part: Number(action) })
    })
    try {
      const engine = new SyncEngine(a.db, a.v.id, client)
      await engine.run()
      expect(actions).toEqual(['0'])
      expect((await a.db.dirty.get(f.id))?.rev).toBe(f.rev)
      expect((await a.db.statuses.get(a.v.id))?.state).toBe('paused')
      expect(await a.db.bases.count()).toBe(0)
    } finally {
      peer.close()
    }
  }, false))

it('cancels a stale deletion if another tab restores the file while listing', () =>
  pair(async (a, _b, p) => {
    const [deleted] = await a.db.trash([await note(a)])
    const list = p.list.bind(p)
    p.list = async (cursor) => {
      const listing = await list(cursor)
      await a.db.trash([deleted], true)
      return listing
    }
    await expect(run(a)).rejects.toThrow()
    expect(p.removed).toHaveLength(0)
    expect(p.objects.size).toBe(1)
    p.list = list
    await run(a)
    expect((await note(a)).deleted).toBeUndefined()
    expect(await a.db.dirty.count()).toBe(0)
  }))

it('requires the original root and starts with a full scan after an abandoned operation', () =>
  pair(async (a, _b, p) => {
    let requests = 0
    const connection = { ...a.v.connection!, root: 'moved' }
    const wrong = new HttpProvider(connection, serverCapabilities, async () => {
      requests++
      throw Error('wrong root')
    })
    const engine = new SyncEngine(a.db, a.v.id, wrong)
    await expect(engine.run()).rejects.toThrow()
    await expect(engine.pause()).rejects.toThrow()
    expect(requests).toBe(0)
    await a.db.statuses.put({
      vault: a.v.id,
      cursor: 'outdated',
      attempt: crypto.randomUUID(),
      state: 'syncing',
    })
    const list = p.list.bind(p)
    let first: string | undefined = 'not called'
    p.list = async (c) => {
      first = c
      return list(c)
    }
    await run(a)
    expect(first).toBeUndefined()
    const state = await a.db.statuses.get(a.v.id)
    expect(state?.attempt).toBeUndefined()
    expect(state?.cursor).toBe('c1')
  }))

it('keeps distinct final paragraphs and preserves the local line convention for section choices', () => {
  const parts = [{ text: 'Header\r\n' }, { mine: 'First', theirs: 'Second', base: 'Initial' }]
  expect(selectSections(parts, { 1: 'both' }, 'Header\r\nFirst')).toBe('Header\r\nFirst\r\nSecond')
  expect(selectSections(parts, { 1: 'theirs' }, 'Header\r\nFirst')).toBe('Header\r\nSecond')
  expect(selectSections([{ mine: 'A\n', theirs: 'B\n', base: '' }], { 0: 'both' }, 'A\n')).toBe(
    'A\nB\n',
  )
  expect(selectSections([{ mine: '', theirs: 'B', base: '' }], { 0: 'both' }, '')).toBe('B')
})

it('confirms incremental removal against a fresh listing before moving a local file to trash', () =>
  pair(async (a, _b, p) => {
    const target = await note(a)
    await a.db.create(a.v.id, 'Second')
    await run(a)
    const id = (await a.db.bases.get(target.id))!.remote.id
    const list = p.list.bind(p)
    let rescans = 0
    p.list = async (cursor) => {
      if (cursor)
        return { files: [], removed: [id], complete: true, incremental: true, cursor: 'delayed' }
      rescans++
      return list()
    }
    await a.engine.run()
    expect(rescans).toBe(1)
    expect((await note(a)).rev).toBe(target.rev)
    expect((await a.db.bases.get(target.id))?.remote.id).toBe(id)
  }))
it('refuses overlapping and incomplete HTTP listing pages even if the last page looks complete', async () => {
  const connection = {
    origin: 'https://example.invalid',
    provider: 'server' as const,
    account: 'owner',
    root: 'test',
  }
  const pages = [
    { complete: false, next: 'p2', files: [], removed: [] },
    { complete: true, files: [], removed: [] },
  ]
  const api = new HttpProvider(connection, serverCapabilities, async () => Response.json(pages.shift()))
  await expect(api.list()).rejects.toThrow()
  const f = { id: 'live', path: 'A.md', modified: 1, size: 0, rev: 'original' }
  await expect(
    planSync([], [], new Set(), { complete: true, files: [f], removed: [f.id] }),
  ).rejects.toThrow()
})
