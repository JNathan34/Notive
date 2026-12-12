// Offline round trip through the production editor. No real folders, accounts or vaults.
import { once } from 'node:events'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium, webkit, expect } from '@playwright/test'
import { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { button, dialog, editor, fits } from '../e2e/steps.ts'

const size = Number(process.argv[2] ?? 1000)
assert(Number.isInteger(size) && size >= 100 && size <= 10000, 'Choose between 100 and 10000 notes.')
const attachmentMiB = Number(process.argv[4] ?? 12)
assert(
  Number.isInteger(attachmentMiB) && attachmentMiB >= 1 && attachmentMiB <= 40,
  'Choose an attachment of 1–40 MiB.',
)
const readers =
  (process.argv[3] ?? 'both') === 'both'
    ? [chromium, webkit]
    : [chromium, webkit].filter((engine) => engine.name() === process.argv[3])
assert(readers.length)
const title = (i) => 'Observation ' + String(i).padStart(5, '0')
const path = (i) => 'Journal/' + String(Math.floor(i / 100)).padStart(3, '0') + '/' + title(i) + '.md'
const at = size - 1
const addition = 'Saved offline · résumé 水草'
const edited = path(at)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const expected = new Map()
let newHash
const folder = 'Empty/未使用'
const manifest = '.vault/manifest.json'
async function prepare() {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 })
  const add = async (name, data) => {
    const bytes = Buffer.from(data)
    expected.set(name, hash(bytes))
    await zip.add('Notebook/' + name, new Uint8ArrayReader(bytes))
    if (name === edited) newHash = hash(Buffer.concat([bytes, Buffer.from(addition)]))
  }
  for (let i = 0; i < size; i++) {
    const eol = i === at ? '\n' : i % 2 === 0 ? '\r\n' : '\n'
    const lines = [
      '---',
      'field_id: ' + i,
      "unknown: {value: 'preserve', order: [2, 1]}",
      'tags: [water, 測定]',
      '---',
      '# ' + title(i),
      '',
      'See [[' + title((i + 1) % size) + ']] · café · 🌱  ',
      '',
      '- [ ] Survey reeds',
      '',
    ]
    await add(path(i), (i % 3 === 0 ? '\uFEFF' : '') + lines.join(eol))
  }
  await add('Plan.canvas', '{"nodes":[],"edges":[],"extra":{"colour":"purple"}}\r\n')
  await add('Media/空.bin', Buffer.alloc(0))
  await add('Media/Observation 早.dat', randomBytes(attachmentMiB * 1024 * 1024))
  await zip.add('Notebook/' + folder + '/', undefined, { directory: true })
  await zip.add('Notebook/.obsidian/workspace.json', new Uint8ArrayReader(Buffer.from('{}')))
  return Buffer.from(await zip.close())
}
async function verify(data) {
  const zip = new ZipReader(new Uint8ArrayReader(data), { useWebWorkers: false, strictness: 'strict' })
  const files = new Map()
  const folders = new Set()
  let meta
  try {
    for (const item of await zip.getEntries()) {
      assert(!item.encrypted && !item.symlink)
      if (item.directory) {
        assert(!folders.has(item.filename))
        folders.add(item.filename)
        continue
      }
      const bytes = Buffer.from(
        await item.getData(new Uint8ArrayWriter(), {
          checkSignature: true,
          checkOverlappingEntry: true,
        }),
      )
      if (item.filename === manifest) {
        assert(!meta)
        meta = JSON.parse(bytes.toString('utf8'))
        continue
      }
      assert(expected.has(item.filename) && !files.has(item.filename), item.filename)
      const digest = hash(bytes)
      assert.equal(
        digest,
        item.filename === edited ? newHash : expected.get(item.filename),
        item.filename,
      )
      files.set(item.filename, digest)
    }
    assert.equal(files.size, expected.size)
    assert(folders.has(folder + '/'))
    assert.equal(meta.version, 1)
    assert.equal(meta.files.length, files.size + folders.size)
    const inventory = new Set()
    for (const entry of meta.files) {
      assert(!inventory.has(entry.path))
      inventory.add(entry.path)
      assert(files.has(entry.path) || folders.has(entry.path + '/'))
      assert.equal(entry.sha256, files.get(entry.path) ?? hash(''))
    }
  } finally {
    await zip.close()
  }
}
const first = await prepare()
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address()
probe.close()
await once(probe, 'close')
const preview = spawn(process.execPath, ['scripts/serve.mjs'], {
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, FOLIO_PREVIEW_PORT: String(port) },
})
const stop = once(preview, 'exit')
const timeout = 240000
try {
  assert(
    await Promise.race([once(preview.stdout, 'data').then(() => true), stop.then(() => false)]),
    'Could not start isolated preview',
  )
  for (const engine of readers) {
    const browser = await engine.launch()
    try {
      let payload = first
      for (const mode of ['import', 'restore']) {
        const ctx = await browser.newContext({
          baseURL: 'http://127.0.0.1:' + port,
          viewport: { width: 1400, height: 900 },
        })
        const page = await ctx.newPage()
        page.setDefaultTimeout(timeout)
        const errors = []
        page.on('pageerror', (e) => errors.push(e.name))
        await page.goto('/')
        await expect
          .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30000 })
          .toBe(true)
        await ctx.setOffline(true)
        await page.reload()
        await button(page, 'Import an existing vault').click()
        const start = performance.now()
        const trace = (step) =>
          console.log(engine.name(), mode, step, Math.round(performance.now() - start), 'ms')
        trace('reading')
        await page
          .locator('input[accept=".zip"]')
          .setInputFiles({ name: 'Notebook.zip', mimeType: 'application/zip', buffer: payload })
        await expect(dialog(page)).toContainText(
          mode === 'import' ? 'Import checked' : 'Backup verified',
          { timeout },
        )
        await expect(dialog(page)).toContainText(
          size + ' notes · 2 attachments · 1 canvas · ' + (mode === 'import' ? 1 : 0) + ' skipped',
        )
        const checked = performance.now()
        trace('reviewed archive')
        await page.getByLabel('Ask this browser to keep local data').uncheck()
        await button(dialog(page), 'Import as new vault').click()
        const confirmed = performance.now()
        trace('confirmed storage')
        await button(page, 'Search').waitFor({ state: 'visible' })
        const ready = performance.now()
        trace('opened vault')
        await button(page, 'Search').click()
        const search = page.getByLabel('Search notes', { exact: true })
        await search.fill('file:"' + title(at) + '"')
        await search.press('Enter')
        await expect(page.locator('.breadcrumb')).toContainText(title(at), { timeout })
        const opened = performance.now()
        trace('found last note')
        await button(page, 'Source').click()
        await expect(editor(page)).toContainText('unknown:')
        if (mode === 'import') {
          await editor(page).click()
          await page.keyboard.press('Control+End')
          await page.keyboard.insertText(addition)
          await page.keyboard.press('Control+s')
          await expect(page.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
        }
        await expect(editor(page)).toContainText(addition)
        await page.reload()
        await expect(editor(page)).toContainText(addition, { timeout })
        await fits(page)
        const saved = page.waitForEvent('download')
        const before = performance.now()
        trace('reopened offline and exporting')
        await button(page.locator('footer'), 'Export vault').click()
        const download = await saved
        payload = await readFile(await download.path())
        const finished = performance.now()
        assert.deepEqual(errors, [])
        await ctx.close()
        await verify(payload)
        console.log(
          engine.name(),
          mode,
          size,
          'notes, ' + attachmentMiB + ' MiB, SHA-256 verified. Timings in ms',
          JSON.stringify({
            load: Math.round(ready - start),
            check: Math.round(checked - start),
            saveAndOpen: Math.round(ready - confirmed),
            searchAndOpen: Math.round(opened - ready),
            export: Math.round(finished - before),
          }),
        )
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  if (preview.exitCode === null) preview.kill()
  await stop
}
