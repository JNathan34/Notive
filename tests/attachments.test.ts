import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import { id, lines } from '../packages/core/bytes.ts'
import { analyse, LinkIndex } from '../packages/core/markdown.ts'
import { attachFiles } from '../packages/storage/attachments.ts'
import { Library } from '../packages/storage/db.ts'

async function example() {
  const db = new Library('files-' + id()),
    vault = await db.createVault('Test')
  const text = '\uFEFF# Name\r\n\nHere\r\nKeep this text'
  const note = await db.create(vault.id, 'Trips/Log', 'note', text)
  const target = { id: note.id, source: lines(text), position: lines(text).indexOf('Keep') }
  const files = [
    new File(['a'], 'image.png'),
    new File(['b'], 'Image.png'),
    new File(['c'], '#3 [spring] (test).txt'),
  ]
  return { db, note, target, files }
}
it('stores attachments with portable, unique links, keeping original line endings and the selected text', async () => {
  const { db, note, target, files } = await example()
  try {
    const updates: number[] = []
    const { file, paths } = await attachFiles(db, note, target, files, {
      progress: (s) => updates.push(s.done),
    })
    expect(paths).toEqual([
      'Attachments/image.png',
      'Attachments/Image 2.png',
      'Attachments/#3 [spring] (test).txt',
    ])
    expect(file.text.startsWith('\uFEFF# Name\r\n\nHere\r\n![[/Attachments/image.png]]')).toBe(true)
    expect(file.text.endsWith('Keep this text')).toBe(true)
    expect(updates.at(-1)).toBe(3)
    const references = analyse(file.text).links
    expect(references).toHaveLength(3)
    const index = new LinkIndex()
    index.update(await db.entries(note.vault))
    expect(references.map((ref) => index.resolve(file, ref)[0]?.path)).toEqual(paths)
    expect((await db.versions(note.vault, note.id))[0].entry.text).toBe(note.text)
    for (const [i, path] of paths.entries()) {
      const saved = await db.find(note.vault, path)
      expect(await (await db.blob(note.vault, saved!.blob!)).text()).toBe(await files[i].text())
    }
  } finally {
    await db.delete()
  }
})
it('rejects a changed source, cancellation and an invalid attachment without persisting orphan blobs', async () => {
  const { db, note, target, files } = await example()
  try {
    const ctl = new AbortController()
    await expect(
      attachFiles(db, note, target, files, {
        signal: ctl.signal,
        progress: ({ done }) => {
          if (done) ctl.abort()
        },
      }),
    ).rejects.toThrow()
    await expect(attachFiles(db, note, target, [new File(['bad'], '../asset.png')])).rejects.toThrow()
    await expect(attachFiles(db, note, target, [new File(['md'], 'Draft.md')])).rejects.toThrow()
    await expect(attachFiles(db, note, { ...target, id: id() }, files)).rejects.toThrow()
    const edited = await db.edit(note, 'Another edit')
    await expect(attachFiles(db, note, target, files)).rejects.toThrow()
    expect(await db.blobs.count()).toBe(0)
    expect((await db.files.get(note.id))?.rev).toBe(edited.rev)
    expect((await db.entries(note.vault)).filter((f) => f.kind === 'asset')).toHaveLength(0)
  } finally {
    await db.delete()
  }
})

it('blocks inline previews for active or mismatched content while preserving original bytes', async () => {
  const { previewType } = await import('../packages/security/preview.ts')
  const active = new Blob(['<svg onload="alert(1)"></svg>'], { type: 'image/png' })
  for (const path of [
    'claim.png',
    'claim.svg',
    'claim.pdf',
    'claim.mp4',
    'claim.html',
    'claim.jpg',
    'claim.webm',
    'claim.wav',
  ]) {
    expect(await previewType(path, active)).toBeUndefined()
  }
  expect(await active.text()).toContain('<svg')
  expect(await previewType('log.txt', new Blob(['hello']))).toBe('text/plain')
  expect(await previewType('log.txt', new Blob(['a\0b']))).toBeUndefined()
  expect(await previewType('scan.PDF', new Blob(['%PDF-1.7']))).toBe('application/pdf')
  expect(await previewType('stamp.jpeg', new Blob([new Uint8Array([255, 216, 255, 224])]))).toBe(
    'image/jpeg',
  )
})
