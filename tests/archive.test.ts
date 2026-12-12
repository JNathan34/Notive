import 'fake-indexeddb/auto'
import { it, expect, vi } from 'vitest'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { sha, bytes } from '../packages/core/bytes.ts'
import { exportZip, readZip, readFolder } from '../packages/storage/archive.ts'
import { Library } from '../packages/storage/db.ts'

const manifest = '.vault/manifest.json'
async function stored(items: [string, string | Uint8Array][]) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 })
  for (const [name, data] of items) {
    await zip.add(name, new Uint8ArrayReader(typeof data === 'string' ? bytes(data) : data))
  }
  return zip.close()
}
async function withDatabase(run: (db: Library) => Promise<void>) {
  const db = new Library('archive-' + crypto.randomUUID())
  try {
    await run(db)
  } finally {
    vi.restoreAllMocks()
    await db.delete()
  }
}

it('bounds ZIP input reads and verifies short, long and empty files across digest batches', async () => {
  const long = '\uFEFF---\r\nunknown: [α, β]\r\n---\r\n' + '潮🌱'.repeat(41000)
  const expected: [string, string | Uint8Array][] = Array.from({ length: 75 }, (_, i) => [
    'N' + i + '.md',
    i === 31 ? long : i === 70 ? '' : '# 調査 ' + i + '\r\n',
  ])
  expected.splice(
    33,
    0,
    ['Empty.dat', new Uint8Array(0)],
    ['Blob.dat', new Uint8Array(1536 * 1024 + 47).fill(184)],
    ['Draft.canvas', '{"nodes":[],"unknown":true}'],
  )
  const files = await Promise.all(
    expected.map(async ([path, data]) => ({ path, sha256: await sha(data) })),
  )
  const input = await stored([...expected, [manifest, JSON.stringify({ version: 1, files })]])
  const reads: number[] = []
  class MeasuredBlob extends Blob {
    override slice(start = 0, end = this.size, type?: string) {
      reads.push(end - start)
      return super.slice(start, end, type)
    }
    override async arrayBuffer(): Promise<ArrayBuffer> {
      throw Error('Do not load this entire ZIP into memory.')
    }
  }
  const seen: number[] = []
  const report = await readZip(new MeasuredBlob([input]), {
    progress: (done, total) => {
      expect(total).toBe(expected.length + 1)
      seen.push(done)
    },
  })
  expect(report.verified).toBe(true)
  expect(seen).toEqual(Array.from({ length: expected.length + 1 }, (_, i) => i + 1))
  expect(reads.length).toBeGreaterThan(1)
  expect(Math.max(...reads)).toBeLessThan(input.length)
  expect(report.items).toHaveLength(expected.length)
  for (const [index, [path, data]] of expected.entries()) {
    const actual = report.items[index]
    expect(actual.file.path).toBe(path)
    if (typeof data === 'string') {
      expect(actual.file.text).toBe(data)
      expect(actual.data).toBeUndefined()
    } else {
      expect(actual.data).toBeInstanceOf(Blob)
      expect(await sha(actual.data!)).toBe(files[index].sha256)
    }
  }
})
it('rejects a corrupt entry, invalid UTF-8 and an incorrect final partial-batch hash', async () => {
  const message = 'plain text in stored entry'
  const zip = await stored([['original.md', message]])
  const at = Buffer.from(zip).indexOf(message)
  expect(at).toBeGreaterThan(0)
  zip[at] ^= 1
  await expect(readZip(new Blob([zip]))).rejects.toThrow(/signature|CRC|checksum/i)
  const invalid = await stored([['A.md', new Uint8Array([0xf0, 0x8f, 0x8f])]])
  await expect(readZip(new Blob([invalid]))).rejects.toThrow(/UTF-8/)
  const notes: [string, string][] = Array.from({ length: 33 }, (_, i) => ['N' + i + '.md', 'a'])
  const files = notes.map(([path]) => ({ path, sha256: '' }))
  const digest = await sha('a')
  for (const item of files) item.sha256 = digest
  files.at(-1)!.sha256 = await sha('b')
  const bad = await stored([...notes, [manifest, JSON.stringify({ version: 1, files })]])
  await expect(readZip(new Blob([bad]))).rejects.toThrow('Backup hash mismatch at N32.md')
})
it('reads a folder note once, checks the same bytes and honours cancellation at the last entry', async () => {
  const original = '\uFEFF# Field work\r\n'
  const note = new File([original], 'Field.md')
  const read = vi.spyOn(note, 'arrayBuffer')
  expect((await readFolder([note])).items[0].file.text).toBe(original)
  expect(read).toHaveBeenCalledTimes(1)
  read.mockRestore()
  const controller = new AbortController()
  await expect(
    readFolder([note], { signal: controller.signal, progress: () => controller.abort() }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  const input = new Blob([
    await stored([
      ['A.md', 'a'],
      ['B.md', 'b'],
    ]),
  ])
  const readSlice = vi.spyOn(input, 'slice')
  await expect(readZip(input, { signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(readSlice).not.toHaveBeenCalled()
  readSlice.mockRestore()
  const active = new AbortController()
  await expect(
    readZip(input, {
      signal: active.signal,
      progress: (done, total) => {
        if (done === total) active.abort()
      },
    }),
  ).rejects.toMatchObject({ name: 'AbortError' })
})
it('rolls back imports if a fresh file ID collides with another vault', () =>
  withDatabase(async (db) => {
    const first = await db.createVault('Original')
    const entry = await db.create(first.id, 'Diary', 'note', 'keep this')
    const fresh = crypto.randomUUID()
    vi.spyOn(crypto, 'randomUUID')
      .mockReturnValueOnce(fresh)
      .mockReturnValueOnce(entry.id as ReturnType<typeof crypto.randomUUID>)
    await expect(
      db.createVault('Second', [{ file: { path: 'Copy.md', kind: 'note', text: 'different' } }]),
    ).rejects.toThrow()
    vi.restoreAllMocks()
    expect(await db.vaults.get(fresh)).toBeUndefined()
    expect(await db.files.get(entry.id)).toEqual(entry)
    expect(await db.vaults.count()).toBe(1)
    expect(await db.files.count()).toBe(1)
  }))
it('aborts a ZIP export during the final entry and still allows a verified retry', () =>
  withDatabase(async (db) => {
    const v = await db.createVault('Export', [
      { file: { path: 'Record.md', kind: 'note', text: '# saved' } },
    ])
    const ctl = new AbortController()
    await expect(
      exportZip(db, v.id, '', {
        signal: ctl.signal,
        progress: (done, total) => {
          if (done === total) ctl.abort()
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    const verify = new AbortController()
    await expect(
      exportZip(db, v.id, '', {
        signal: verify.signal,
        verifyProgress: (done, total) => {
          if (done === total) verify.abort()
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    const report = await readZip(await exportZip(db, v.id))
    expect(report.verified).toBe(true)
    expect(report.items[0].file.text).toBe('# saved')
  }))

it('does not replace a conflict belonging to a different vault', () =>
  withDatabase(async (db) => {
    const a = await db.createVault('First')
    const b = await db.createVault('Second')
    const original = await db.create(a.id, 'Notebook', 'note', 'original')
    const other = await db.create(b.id, 'Notebook', 'note', 'different')
    const conflict = {
      id: original.id,
      vault: b.id,
      local: other,
      time: 123,
      message: 'Review this copy',
    }
    await db.conflicts.add(conflict)
    await expect(db.edit(original, 'do not save')).rejects.toThrow('Vault mismatch.')
    expect(await db.conflicts.get(original.id)).toEqual(conflict)
    expect(await db.files.get(original.id)).toEqual(original)
    expect(await db.versions(a.id, original.id)).toHaveLength(0)
  }))
it('rejects malformed inventory rows before trusting view flags', async () => {
  const bad = await stored([
    ['One.md', 'x'],
    [manifest, JSON.stringify({ version: 1, files: [null] })],
  ])
  await expect(readZip(new Blob([bad]))).rejects.toThrow('Invalid backup manifest.')
})
