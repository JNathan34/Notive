import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import { projectionChanges } from '../packages/search/feed.ts'
import { Projector } from '../packages/search/project.ts'
import { analyse } from '../packages/core/markdown.ts'
import { Library, change, created } from '../packages/storage/db.ts'
import { readZip, exportZip } from '../packages/storage/archive.ts'
import { errorText, sha } from '../packages/core/bytes.ts'
import Dexie from 'dexie'
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js'

it('explains a direct and wrapped storage refusal without exposing database details', () => {
  const quota = new DOMException('Private diagnostic', 'QuotaExceededError')
  for (const failure of [
    quota,
    new Dexie.QuotaExceededError('Private diagnostic'),
    new Dexie.AbortError(quota),
  ]) {
    expect(errorText(failure)).toBe('Device storage is full. Free some space and try again.')
  }
})
it('keeps ordinary cancellations and other errors distinct from a storage limit', () => {
  const cancelled = new DOMException('Cancelled by user', 'AbortError')
  expect(errorText(cancelled)).toBe('Cancelled by user')
  expect(errorText(new Error('QuotaExceededError in a note title'))).toBe(
    'QuotaExceededError in a note title',
  )
  expect(errorText('Offline')).toBe('Offline')
})

async function database(run: (db: Library) => Promise<void>) {
  const db = new Library('db-' + crypto.randomUUID())
  try {
    await run(db)
  } finally {
    await db.delete()
  }
}
it('reopens legacy Blob and buffer attachments and keeps both byte-exact in a verified export', async () => {
  await database(async (db) => {
    const content = new Uint8Array([0, 255, 3, 0, 42])
    const input = new Blob([content], { type: 'application/octet-stream' })
    const vault = await db.createVault('Mixed attachments', [
      { file: { path: 'Legacy.bin', kind: 'asset' }, data: input },
      { file: { path: 'Empty.bin', kind: 'asset' }, data: new Blob([]) },
      { file: { path: 'Buffer.bin', kind: 'asset' }, data: input },
    ])
    const old = (await db.find(vault.id, 'Legacy.bin'))!.blob!
    await db.blobs.put({ id: old, vault: vault.id, data: input })
    const current = (await db.find(vault.id, 'Buffer.bin'))!.blob!
    expect((await db.blobs.get(current))!.data).toBeInstanceOf(ArrayBuffer)
    db.close()
    await db.open()
    expect((await db.blob(vault.id, current)).type).toBe(input.type)
    await expect(db.blob('other', current)).rejects.toThrow()
    const backup = await readZip(await exportZip(db, vault.id))
    expect(backup.verified).toBe(true)
    expect(backup.items).toHaveLength(3)
    for (const item of backup.items)
      expect(new Uint8Array(await item.data!.arrayBuffer())).toEqual(
        item.file.path === 'Empty.bin' ? new Uint8Array() : content,
      )
  })
})
it('reopens Markdown, protects vault boundaries and recovers trash', () =>
  database(async (db) => {
    const a = await db.createVault('A'),
      b = await db.createVault('B')
    const f = await db.create(a.id, 'Notes/Alpha', 'note', 'body')
    await db.create(b.id, 'Notes/Alpha', 'note', 'private')
    db.close()
    await db.open()
    expect((await db.find(a.id, 'Notes/Alpha.md'))?.text).toBe('body')
    await expect(db.commit(b.id, [change(f, { text: 'oops' })], 'wrong vault')).rejects.toThrow()
    await db.trash([f])
    expect(await db.find(a.id, f.path)).toBeUndefined()
    const gone = await db.files.get(f.id)
    await expect(db.purge(gone!, 'yes')).rejects.toThrow()
    await db.trash([gone!], true)
    expect((await db.files.get(f.id))?.text).toBe('body')
    expect((await db.find(b.id, 'Notes/Alpha.md'))?.text).toBe('private')
  }))
it('rolls back a conflicting batch instead of partially moving files', () =>
  database(async (db) => {
    const v = await db.createVault('A')
    const f = await db.create(v.id, 'A')
    await db.create(v.id, 'B')
    await expect(
      db.commit(
        v.id,
        [change(f, { text: 'unsafe' }), created(v.id, { kind: 'note', path: 'b.md' })],
        'test',
      ),
    ).rejects.toThrow()
    expect((await db.files.get(f.id))?.text).toBe('')
    expect(await db.versions(v.id, f.id)).toHaveLength(0)
  }))
it('preserves revisions, repairs linked folders and rejects stale edits', () =>
  database(async (db) => {
    const v = await db.createVault('A'),
      a = await db.create(v.id, 'A', 'note', '[[F/B]]'),
      b = await db.create(v.id, 'F/B')
    const folder = await db.find(v.id, 'F')
    await db.move(v.id, new Map([[folder!.id, 'f']]))
    expect((await db.files.get(a.id))?.text).toBe('[[f/B]]')
    await expect(db.edit(b, 'stale')).rejects.toThrow()
    const fresh = await db.files.get(b.id),
      edited = await db.edit(fresh!, 'version two')
    const versions = await db.versions(v.id, b.id)
    const restored = await db.restoreVersion(edited, versions[0])
    expect(restored.text).toBe('')
    expect((await db.versions(v.id, b.id)).some((v) => v.entry.text === 'version two')).toBe(true)
  }))
it('round trips verified bytes, empty folders, BOM, CRLF and unknown frontmatter', () =>
  database(async (db) => {
    const text = '\uFEFF---\r\nunknown: field\r\n---\r\n[[Other]]\r\n',
      asset = new Blob([new Uint8Array([255, 0, 125, 1, 2])])
    const v = await db.createVault('A', [
      { file: { path: 'N.md', kind: 'note', text } },
      { file: { path: 'Empty', kind: 'folder' } },
      { file: { path: 'Files/a.bin', kind: 'asset' }, data: asset },
    ])
    const r = await readZip(await exportZip(db, v.id))
    expect(r.verified).toBe(true)
    const b = await db.createVault('B', r.items)
    expect((await db.find(b.id, 'N.md'))?.text).toBe(text)
    expect((await db.find(b.id, 'Empty'))?.kind).toBe('folder')
    const f = await db.find(b.id, 'Files/a.bin')
    expect(await sha(await db.blob(b.id, f!.blob!))).toBe(await sha(asset))
  }))
it('skips Obsidian plugins and rejects incompatible names and invalid backup hashes', async () => {
  async function zip(paths: string[]) {
    const w = new ZipWriter(new BlobWriter(), { useWebWorkers: false })
    for (const f of paths)
      await w.add(
        f,
        new BlobReader(new Blob([f.endsWith('.json') ? '{"version":1,"files":[]}' : '# Note'])),
      )
    return w.close()
  }
  const report = await readZip(await zip(['Vault/Notes/a.md', 'Vault/.obsidian/plugins/x/main.js']))
  expect(report.items[0].file.path).toBe('Notes/a.md')
  expect(report.skipped).toHaveLength(1)
  await expect(readZip(await zip(['A.md', 'a.md']))).rejects.toThrow()
  await expect(readZip(await zip(['Note.md', '.vault/manifest.json']))).rejects.toThrow()
})
it('commits queued intent with the working file and blocks disconnect while dirty', () =>
  database(async (db) => {
    const v = await db.createVault('Linked', [], {
      provider: 'server',
      root: 'x',
      account: 'u',
      origin: 'https://example.invalid',
    })
    const f = await db.create(v.id, 'Design')
    const e = await db.edit(f, 'pending')
    expect((await db.dirty.get(f.id))?.rev).toBe(e.rev)
    await expect(db.detach(v.id)).rejects.toThrow()
    expect((await db.entries(v.id))[0].text).toBe('pending')
  }))

it('restores portable view settings by path without carrying other device credentials or permissions', () =>
  database(async (db) => {
    const v = await db.createVault('One', [], {
      provider: 'dropbox',
      origin: 'https://cloud.invalid',
      account: 'other-device-identity',
      root: 'other-device-root',
    })
    const n = await db.create(v.id, 'Templates/Diary', 'note', '{{title}}')
    const folder = (await db.find(v.id, 'Templates'))!
    await db.configure(v.id, {
      dailyTemplate: n.id,
      weeklyTemplate: n.id,
      saved: ['tag:research'],
      colours: { [folder.id]: '#115599' },
      icons: { [folder.id]: '📘' },
    })
    const archive = await exportZip(db, v.id)
    const report = await readZip(archive)
    expect(report.verified).toBe(true)
    const other = await db.createVault('Two', report.items, undefined, report.settings)
    const otherFolder = (await db.find(other.id, 'Templates'))!
    const otherNote = (await db.find(other.id, 'Templates/Diary.md'))!
    expect(otherFolder.id === folder.id).toBe(false)
    expect(other.dailyTemplate).toBe(otherNote.id)
    expect(other.weeklyTemplate).toBe(otherNote.id)
    expect(other.saved).toEqual(['tag:research'])
    expect(other.icons[otherFolder.id]).toBe('📘')
    expect(other.colours[otherFolder.id]).toBe('#115599')
    expect(other.connection).toBeUndefined()
    expect(JSON.stringify(report.settings).includes('other-device')).toBe(false)
    expect((await readZip(await exportZip(db, v.id, 'Templates'))).settings?.saved).toEqual([])
  }))

it('refreshes across two database handles and reloads if the change history has advanced', () =>
  database(async (db) => {
    const v = await db.createVault('Research'),
      b = await db.createVault('Other')
    let a = await db.create(v.id, 'A', 'note', 'one')
    const fixed = await db.create(v.id, 'B', 'note', 'constant')
    const other = new Library(db.name)
    try {
      const initial = await other.snapshot(v.id)
      a = await db.edit(a, 'two')
      a = await db.edit(a, 'three')
      const delta = await other.snapshot(v.id, initial)
      const position = initial.positions.get(fixed.id)!
      expect(delta.positions === initial.positions).toBe(true)
      expect(delta.files[position] === initial.files[position]).toBe(true)
      expect(delta.files[delta.positions.get(a.id)!].text).toBe('three')
      for (let i = 0; i < 18; i++) a = await db.edit(a, 'change ' + i)
      const refreshed = await other.snapshot(v.id, delta)
      expect(refreshed.positions === delta.positions).toBe(false)
      expect(refreshed.files[refreshed.positions.get(a.id)!].text).toBe('change 17')
      await db.move(v.id, new Map([[a.id, 'New/C.md']]))
      const moved = await other.snapshot(v.id, refreshed)
      expect(moved.files[moved.positions.get(a.id)!].path).toBe('New/C.md')
      expect(moved.files.some((f) => f.path === 'New' && f.kind === 'folder')).toBe(true)
      expect((await other.snapshot(b.id, moved)).files).toHaveLength(0)
      await db.trash([fixed])
      const gone = (await db.files.get(fixed.id))!
      await db.purge(gone, gone.path)
      expect((await other.snapshot(v.id, moved)).positions.has(fixed.id)).toBe(false)
    } finally {
      other.close()
    }
  }))

it('repairs only the selected parsed reference, keeping aliases, fragments and line endings', () =>
  database(async (db) => {
    const a = await db.createVault('A'),
      b = await db.createVault('B')
    const original =
      '---\r\ncustom: "yes"\r\n---\r\n![[Old#Heading|label]] and [[Old]]\r\n[text](old.md#part) `[[Old]]`'
    const source = await db.create(a.id, 'Notes/Source', 'note', original)
    const target = await db.create(a.id, 'Library/New name')
    const denied = await db.create(b.id, 'Wrong')
    const ref = analyse(original).links[0]
    await expect(db.repairLink(source, ref, denied)).rejects.toThrow()
    const repaired = await db.repairLink(source, ref, target)
    expect(repaired.text).toBe(original.replace('Old#', '/Library/New name.md#'))
    await expect(db.repairLink(source, ref, target)).rejects.toThrow()
    const markdown = analyse(repaired.text).links.at(-1)!
    const next = await db.repairLink(repaired, markdown, target)
    expect(next.text).toBe(repaired.text.replace('old.md', '../Library/New%20name.md'))
    await db.move(a.id, new Map([[target.id, 'Library/Other.md']]))
    await expect(db.repairLink(next, analyse(next.text).links[1], target)).rejects.toThrow()
    expect((await db.versions(a.id, source.id)).some((s) => s.entry.text === original)).toBe(true)
  }))

it('sends every missed edit, recovers after a journal gap and isolates the next vault', () =>
  database(async (db) => {
    const home = await db.createVault('Studio'),
      other = await db.createVault('Garden')
    let a = await db.create(home.id, 'A', 'note', '#one'),
      b = await db.create(home.id, 'B', 'note', '[[A]]')
    const first = await db.snapshot(home.id)
    const p = new Projector()
    const query = { version: 1, details: true, tasks: true, focus: a.id }
    const start = p.run({ ...query, ...projectionChanges(first) })
    expect(start.summary.incoming).toEqual([b.id])
    expect(projectionChanges(first, first).changed).toHaveLength(0)
    b = await db.edit(b, 'A is here #two')
    const middle = await db.snapshot(home.id, first)
    a = await db.edit(a, '#three')
    b = await db.edit(b, 'A is over here #four')
    const last = await db.snapshot(home.id, middle)
    const changes = projectionChanges(last, first)
    expect(changes.changed.map((f) => f.text).sort()).toEqual(['#three', 'A is over here #four'])
    const updated = p.run({ ...query, ...changes })
    expect(updated.tags).toEqual(['four', 'three'])
    expect(updated.summary.incoming).toHaveLength(0)
    expect(updated.summary.mentions).toEqual([b.id])
    let fresh = last
    for (let i = 0; i < 18; i++) {
      if (i === 0) b = await db.edit(b, '[[A]] #back')
      else a = await db.edit(a, 'change ' + i)
      fresh = await db.snapshot(home.id, fresh)
    }
    const catchup = projectionChanges(fresh, last)
    expect(catchup.changed).toHaveLength(2)
    const result = p.run({ ...query, ...catchup })
    expect(result.summary.incoming).toEqual([b.id])
    expect(result.tags).toEqual(['back'])
    await db.trash([b])
    const trashed = await db.snapshot(home.id, fresh)
    expect(p.run({ ...query, ...projectionChanges(trashed, fresh) }).summary.incoming).toHaveLength(0)
    const old = (await db.files.get(b.id))!
    await db.purge(old, old.path)
    const purged = await db.snapshot(home.id, trashed)
    expect(projectionChanges(purged, trashed).removed).toEqual([b.id])
    const empty = projectionChanges(await db.snapshot(other.id), purged)
    expect(empty.reset).toBe(true)
    expect(p.run({ ...query, ...empty, query: 'change' }).hits).toHaveLength(0)
    expect(p.index.links.entries.size).toBe(0)
  }))

it('rechecks the storage destination and changes made during a disconnect request', () =>
  database(async (db) => {
    const c = {
      provider: 'server' as const,
      root: 'vault',
      account: 'a',
      origin: 'https://vault.example',
    }
    const v = await db.createVault('Team', [], c)
    await db.checkDetach(v.id, c)
    await expect(db.detach(v.id, { ...c, root: 'other' })).rejects.toThrow(/connection changed/)
    const local = await db.create(v.id, 'New entry')
    await expect(db.detach(v.id, c)).rejects.toThrow(/Unsynced/)
    expect((await db.vault(v.id)).connection).toEqual(c)
    expect(await db.dirty.get(local.id)).toBeTruthy()
  }))
