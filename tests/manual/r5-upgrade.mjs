// Optional compatibility drill for the exact handover launcher. Every browser
// profile, note and server belongs to this process. Never visits port 4173.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, expect as pw } from '@playwright/test'
import { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { button, dialog, editor } from '../e2e/steps.ts'

const [previous, next, trusted, channel, ...extra] = process.argv.slice(2)
assert(
  previous &&
    next &&
    /^[0-9a-f]{64}$/.test(trusted) &&
    !extra.length &&
    (!channel || channel === 'chrome'),
  'Pass the original Folio R5 launcher, the new portable launcher and its independently trusted lowercase SHA-256. Optionally add chrome.',
)
const handover = '69aa5654900b1e990a6f15b6b30919dcc1521c02675fb42c61ed972e6e603d44'
const hash = (data) => createHash('sha256').update(data).digest('hex')
const expect = pw.configure({ timeout: 30000 })
const source = 'Field log.md'
const edit = 'Café · 春 — saved in Folio'
const change = '\nNotive · 🌱'
const files = new Map([
  [
    source,
    Buffer.from('---\nunknown: {order: [b, a], id: 047}\n---\n# Field log\n\nSee [[Reeds]]\n\n'),
  ],
  [
    'Notes/Reeds.md',
    Buffer.from(
      '\uFEFF---\r\nexternal: {name: "川", count: 2}\r\n---\r\n# Reeds\r\n![[Marsh.dat]]  \r\n',
    ),
  ],
  ['Media/Marsh.dat', randomBytes(432 * 1024 + 3)],
  ['Media/空.bin', Buffer.alloc(0)],
  ['Plan.canvas', Buffer.from('{"nodes":[],"edges":[],"custom":{"direction":"south"}}\r\n')],
])
async function fixture() {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  for (const [path, bytes] of files) await writer.add('Marsh/' + path, new Uint8ArrayReader(bytes))
  await writer.add('Marsh/Unused/', undefined, { directory: true })
  return Buffer.from(await writer.close())
}
async function exportChecked(page, addition) {
  const start = page.waitForEvent('download')
  await button(page.locator('footer'), 'Export vault').click()
  const bytes = await readFile(await (await start).path())
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })
  try {
    const digests = new Map()
    let manifest
    for (const file of await reader.getEntries()) {
      const name = file.filename
      assert(!file.encrypted && !file.symlink)
      const content = file.directory
        ? Buffer.alloc(0)
        : Buffer.from(
            await file.getData(new Uint8ArrayWriter(), {
              checkSignature: true,
              checkOverlappingEntry: true,
            }),
          )
      if (name === '.vault/manifest.json') {
        assert(!manifest)
        manifest = JSON.parse(content.toString('utf8'))
        continue
      }
      const key = file.directory ? name.replace(/\/$/, '') : name
      assert(!digests.has(key))
      if (!file.directory) {
        const expected = files.get(name)
        assert(expected, name)
        const result = name === source ? Buffer.concat([expected, Buffer.from(addition)]) : expected
        assert.equal(hash(content), hash(result), name)
      }
      digests.set(key, hash(content))
    }
    assert.equal(manifest.version, 1)
    for (const path of [...files.keys(), 'Unused']) assert(digests.has(path), path)
    assert.equal(manifest.files.length, digests.size)
    for (const row of manifest.files) {
      assert.equal(row.sha256, digests.get(row.path), row.path)
      assert(digests.delete(row.path))
    }
    assert.equal(digests.size, 0)
  } finally {
    await reader.close()
  }
  return bytes
}
async function openArchive(page, buffer, restore) {
  await button(page, 'Import an existing vault').click()
  await page
    .locator('input[accept=".zip"]')
    .setInputFiles({ name: 'Marsh.zip', mimeType: 'application/zip', buffer })
  await expect(dialog(page)).toContainText(restore ? 'Backup verified' : '2 notes')
  await page.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(page), 'Import as new vault').click()
  await expect(button(page, 'Search')).toBeVisible()
}
async function enter(page, value) {
  await button(page.locator('.treeScroll'), 'Field log').click()
  if (!(await editor(page).isVisible())) await button(page, 'Source').click()
  else if (!(await editor(page).innerText()).includes('unknown:')) await button(page, 'Source').click()
  await expect(editor(page)).toContainText('unknown:')
  await editor(page).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText(value)
  await page.keyboard.press('Control+s')
  await expect(page.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
  await expect(editor(page)).toContainText(value.trim())
}
async function drill(dir) {
  // Copy only verified bytes, so the originals cannot be opened for writing or switched during a run.
  const old = join(dir, 'r5.mjs'),
    fresh = join(dir, 'notive.mjs')
  for (const [from, to, digest] of [
    [previous, old, handover],
    [next, fresh, trusted],
  ]) {
    const b = await readFile(resolve(from))
    assert.equal(hash(b), digest, 'Unexpected launcher. No files run.')
    await writeFile(to, b, { flag: 'wx' })
  }
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  probe.close()
  await once(probe, 'close')
  assert(port !== 4173)
  const origin = 'http://127.0.0.1:' + port
  let server, stopped, context
  const open = async (profile, offline = false) => {
    context = await chromium.launchPersistentContext(join(dir, profile), {
      channel,
      offline,
      acceptDownloads: true,
      viewport: { width: 1420, height: 910 },
    })
    context.setDefaultTimeout(30000)
    context.setDefaultNavigationTimeout(30000)
    const page = context.pages()[0] || (await context.newPage())
    await page.goto(origin + '/')
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    return page
  }
  const start = async (file) => {
    server = spawn(process.execPath, [file], {
      cwd: dir,
      windowsHide: true,
      env: { FOLIO_PREVIEW_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    stopped = once(server, 'exit')
    let output = ''
    const ready = new Promise((resolve) => {
      server.stdout.on('data', (b) => {
        output += b
        if (output.includes('Open ' + origin)) resolve(true)
      })
      AbortSignal.timeout(30000).addEventListener('abort', () => resolve(false), { once: true })
    })
    assert(await Promise.race([ready, stopped.then(() => false)]), 'Could not start verified launcher')
  }
  const stop = async () => {
    if (!server) return
    if (server.exitCode === null) server.kill()
    await stopped
    server = undefined
  }
  const cacheNames = (page) =>
    page.evaluate(async () => (await caches.keys()).filter((key) => key.startsWith('folio-shell-')))
  try {
    await start(old)
    const page = await open('upgrade')
    await expect(page).toHaveTitle('Folio')
    console.log(
      (channel || 'chromium') +
        ' ' +
        context.browser().version() +
        ' · opened verified Folio R5 in a fresh profile',
    )
    const original = await cacheNames(page)
    assert.equal(original.length, 1)
    await openArchive(page, await fixture(), false)
    await stop()
    await context.setOffline(true)
    await page.reload()
    assert(!(await page.evaluate(() => navigator.onLine)))
    await enter(page, edit)
    const recovery = await exportChecked(page, edit)
    console.log(
      'R5 saved offline. All five files, the empty directory and manifest matched before upgrade.',
    )
    await start(fresh)
    await context.setOffline(false)
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready
      await reg.update()
    })
    await expect
      .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting))
      .toBe(true)
    const both = await cacheNames(page)
    assert.equal(both.length, 2)
    assert(both.includes(original[0]))
    await expect(page).toHaveTitle(/Folio$/)
    await exportChecked(page, edit)
    await context.close()
    await stop()
    const upgraded = await open('upgrade', true)
    await expect(upgraded).toHaveTitle(/Notive$/)
    assert(!(await upgraded.evaluate(() => navigator.onLine)))
    await expect.poll(() => cacheNames(upgraded)).toEqual(both.filter((key) => key !== original[0]))
    await exportChecked(upgraded, edit)
    await enter(upgraded, change)
    await exportChecked(upgraded, edit + change)
    await context.close()
    const again = await open('upgrade', true)
    await expect(again).toHaveTitle(/Notive$/)
    await exportChecked(again, edit + change)
    await context.close()
    console.log(
      'Notive opened the same profile without a server. The offline edit survived a second cold start and export.',
    )
    await start(fresh)
    const restored = await open('restore')
    await expect(restored).toHaveTitle('Notive')
    await stop()
    await context.setOffline(true)
    await restored.reload()
    await openArchive(restored, recovery, true)
    await exportChecked(restored, edit)
    await context.close()
    const checked = await open('restore', true)
    await exportChecked(checked, edit)
    console.log(
      'Independent R5 ZIP restore passed offline. SHA-256 matched both notes, BOM, CRLF, unknown fields, canvas, empty and binary attachments.',
    )
  } finally {
    await context?.close()
    await stop()
  }
}
const workspace = await mkdtempDisposable(join(tmpdir(), 'notive-r5-upgrade-'))
try {
  await drill(workspace.path)
} finally {
  await workspace.remove()
}
