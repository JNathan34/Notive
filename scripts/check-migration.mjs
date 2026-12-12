// This exercise runs after the conflict drill against the same disposable Node
// service. It uses the normal vault chooser, import, review and activation UI.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rmdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { expect as baseExpect } from '@playwright/test'
import { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { button, dialog } from '../tests/e2e/steps.ts'

const expect = baseExpect.configure({ timeout: 20000 })
const sourceName = 'Reed beds'
const targetName = 'Estuary copy'
const empty = 'Empty/植生'
const extra = 'New after verification'
const partBytes = 2 * 1024 * 1024
const finalPartBytes = 1024 * 1024 + 523
const assetBytes = 2 * partBytes + finalPartBytes
const hash = (data) => createHash('sha256').update(data).digest('hex')
const sourceFiles = () =>
  new Map([
    [
      'Coast.md',
      Buffer.from(
        '\uFEFF---\r\nextra_field: {items: [45, 9]}\r\n---\r\n# Coast\r\n[[Journal/Éire]] · 東京\r\n',
      ),
    ],
    ['Journal/Éire.md', Buffer.from('Water 🌿\n![[Assets/鹭.dat]]\n')],
    ['Map.canvas', Buffer.from('{"nodes":[],"edges":[],"unknown":"preserve"}\n')],
    ['Assets/鹭.dat', randomBytes(assetBytes)],
    ['Assets/empty.bin', Buffer.alloc(0)],
  ])
async function fixture(files) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 })
  for (const [path, bytes] of files) await zip.add(sourceName + '/' + path, new Uint8ArrayReader(bytes))
  await zip.add(sourceName + '/' + empty + '/', undefined, { directory: true })
  return Buffer.from(await zip.close())
}
async function compareExport(page, files) {
  const started = page.waitForEvent('download')
  await button(page.locator('footer'), 'Export vault').click()
  const data = await readFile(await (await started).path())
  const zip = new ZipReader(new Uint8ArrayReader(data), { useWebWorkers: false })
  const seen = new Set()
  let manifest,
    folder = false
  try {
    for (const row of await zip.getEntries()) {
      if (row.directory) {
        if (row.filename === empty + '/') folder = true
        continue
      }
      const bytes = await row.getData(new Uint8ArrayWriter(), { checkSignature: true })
      if (row.filename === '.vault/manifest.json') {
        assert(!manifest)
        manifest = JSON.parse(Buffer.from(bytes).toString('utf8'))
      } else {
        assert(files.has(row.filename) && !seen.has(row.filename))
        assert.equal(hash(bytes), hash(files.get(row.filename)))
        seen.add(row.filename)
      }
    }
    assert.equal(seen.size, files.size)
    assert(folder)
    assert.equal(manifest.version, 1)
    for (const [path, bytes] of files)
      assert.equal(manifest.files.find((file) => file.path === path)?.sha256, hash(bytes))
  } finally {
    await zip.close()
  }
}
async function add(page, name) {
  await button(page, name + ' · Switch vault').click()
  await button(dialog(page), 'Add or import a vault').click()
}
async function choose(page, current, next) {
  await button(page, current + ' · Switch vault').click()
  await button(dialog(page), next).click()
  await expect(button(page, next + ' · Switch vault')).toBeVisible()
}
async function selectTarget(page, name) {
  const menu = dialog(page).getByLabel('Empty destination')
  const row = menu.locator('option').filter({ hasText: name + ' · ' })
  await expect(row).toHaveCount(1)
  await menu.selectOption(await row.getAttribute('value'))
  await button(dialog(page), 'Prepare local snapshot').click()
}
async function interrupt(page, origin) {
  // Hold the first accepted ordinary file response until the user cancels.
  // No credential, response or trace is persisted.
  const gate = Promise.withResolvers()
  const matches = (url) => url.origin === origin && url.pathname.endsWith('/sync/write')
  let code
  const hold = async (route) => {
    try {
      const response = await route.fetch({ maxRedirects: 0 })
      code = response.status()
      await gate.promise
    } catch {
      code = 0
    } finally {
      await route.abort('aborted').catch(() => {})
    }
  }
  await page.route(matches, hold, { times: 1 })
  try {
    await button(page, 'Copy and verify files').click()
    await expect.poll(() => code).toBe(200)
    await button(page, 'Stop after current file').click()
  } finally {
    gate.resolve()
    await page.unroute(matches, hold)
  }
  await expect(page.getByText('Transfer stopped.', { exact: false })).toBeVisible()
  await expect(button(page, 'Activate new vault')).toHaveCount(0)
}

export async function checkMigration({ page, storage, origin, restart, peer, phase, acceptedParts }) {
  const files = sourceFiles()
  const roots = async () =>
    (await readdir(join(storage, 'vaults'), { withFileTypes: true }))
      .filter((row) => row.isDirectory() && /^[a-f0-9-]{36}$/i.test(row.name))
      .map((row) => row.name)
  const original = await roots()
  assert.equal(original.length, 1)
  phase('fresh server destination')
  await add(page, 'Fieldwork')
  await button(page, 'Self-hosted server').click()
  await button(dialog(page), 'Connect').click()
  await dialog(page).getByLabel('New vault name').fill(targetName)
  await button(dialog(page), 'Create vault').click()
  await expect(button(page, targetName + ' · Switch vault')).toBeVisible()
  const ids = (await roots()).filter((id) => !original.includes(id))
  assert.equal(ids.length, 1)
  const root = join(storage, 'vaults', ids[0])
  const disk = async () => {
    const entries = await readdir(root, { recursive: true, withFileTypes: true })
    assert(entries.every((e) => !e.isSymbolicLink()))
    for (const row of entries) {
      const path = relative(root, join(row.parentPath, row.name)).replaceAll('\\', '/')
      if (row.isFile()) assert(files.has(path))
      else assert(row.isDirectory() && ['Journal', 'Assets', 'Empty', empty].includes(path))
    }
    const paths = []
    for (const [name, data] of files) {
      let bytes
      try {
        bytes = await readFile(join(root, name))
      } catch (e) {
        if (e.code === 'ENOENT') continue
        throw e
      }
      assert.equal(hash(bytes), hash(data))
      paths.push(name)
    }
    return paths
  }
  phase('local migration source')
  await add(page, targetName)
  await button(page, 'Import an existing vault').click()
  await page.locator('input[accept=".zip"]').setInputFiles({
    name: sourceName + '.zip',
    mimeType: 'application/zip',
    buffer: await fixture(files),
  })
  await button(dialog(page), 'Import as new vault').click()
  await expect(button(page, sourceName + ' · Switch vault')).toBeVisible()
  await compareExport(page, files)
  phase('occupied destination refusal')
  await button(page, 'Sync activity').click()
  await button(page, 'Choose destination').click()
  await selectTarget(page, 'Fieldwork')
  await expect(dialog(page)).toContainText('The destination must be empty')
  phase('local snapshot review')
  await selectTarget(page, targetName)
  await expect(page.getByRole('heading', { name: 'Review your vault copy' })).toBeVisible()
  await expect(page.locator('main')).toContainText(files.size + ' files from ' + sourceName)
  await expect(button(page, 'Activate new vault')).toHaveCount(0)
  assert.deepEqual(await disk(), [])
  const parts = []
  assert.deepEqual(acceptedParts, [])
  const digests = []
  const observe = (response) => {
    const url = new URL(response.url())
    const match = url.pathname.match(/\/transfers\/[^/]+\/(\d+)$/)
    if (url.origin === origin && match && response.request().method() === 'PUT' && response.ok()) {
      parts.push(Number(match[1]))
      const request = response.request()
      // Chromium can omit Blob bodies and network-generated headers. The
      // separate HTTP observer reports lengths from the actual Node listener.
      digests.push(request.headers()['x-content-sha256'])
    }
  }
  // The 5 MiB attachment needs three individually acknowledged requests.
  page.on('response', observe)
  phase('cancel after a committed upload')
  await interrupt(page, origin)
  const partial = await disk()
  assert(partial.length > 0 && partial.length < files.size)
  console.log('Migration refused an occupied vault and stopped after a confirmed partial upload.')
  phase('offline migration review after server and browser restart')
  page = await restart()
  await expect(page.getByRole('heading', { name: 'Review your vault copy' })).toBeVisible()
  await expect(button(page, 'Activate new vault')).toHaveCount(0)
  page.on('response', observe)
  await page.context().setOffline(false)
  phase('resume and verify destination')
  await button(page, 'Copy and verify files').click()
  await expect(page.getByText('Remote bytes match the snapshot.')).toBeVisible({ timeout: 60000 })
  await expect(button(page, 'Activate new vault')).toBeVisible()
  assert.equal((await disk()).length, files.size)
  assert.deepEqual(await readdir(join(root, empty)), [])
  assert.deepEqual(parts, [0, 1, 2])
  await expect.poll(() => acceptedParts.length).toBe(3)
  assert.deepEqual(acceptedParts, [
    { part: 0, bytes: partBytes },
    { part: 1, bytes: partBytes },
    { part: 2, bytes: finalPartBytes },
  ])
  const big = files.get('Assets/鹭.dat')
  assert.deepEqual(
    digests,
    parts.map((part) => hash(big.subarray(part * partBytes, (part + 1) * partBytes))),
  )
  phase('refuse activation after external change')
  await mkdir(join(root, extra))
  await button(page, 'Activate new vault').click()
  await expect(page.locator('main')).toContainText('Destination folders changed')
  assert.deepEqual(await readdir(join(root, extra)), [])
  // Remove only this empty folder just created by the test.
  await rmdir(join(root, extra))
  await button(page, 'Verify again').click()
  await expect(page.getByText('Remote bytes match the snapshot.')).toBeVisible({ timeout: 60000 })
  phase('explicit activation and separate source verification')
  await button(page, 'Activate new vault').click()
  await expect(button(page, targetName + ' · Switch vault')).toBeVisible()
  await compareExport(page, files)
  await choose(page, targetName, sourceName)
  await compareExport(page, files)
  assert.equal((await disk()).length, files.size)
  console.log(
    'Verified activation was blocked by a new directory. Rechecking, explicit activation, both ZIPs and independent server bytes passed.',
  )
  phase('independent client and deferred attachments')
  const second = await peer()
  await add(second, 'Fieldwork')
  await button(second, 'Self-hosted server').click()
  await button(dialog(second), 'Connect').click()
  await dialog(second).getByLabel('New attachments on this device').selectOption('manual')
  await button(dialog(second), targetName).click()
  await expect(button(second, targetName + ' · Switch vault')).toBeVisible()
  await button(second, 'Sync activity').click()
  await expect(second.locator('main')).toContainText('2 online-only attachments')
  const downloads = []
  second.on('download', () => downloads.push(true))
  await button(second.locator('footer'), 'Export vault').click()
  await expect(
    second.locator('[role=alert]').filter({ hasText: 'Download online-only attachments' }),
  ).toBeVisible()
  await button(second, 'Dismiss error').click()
  assert.equal(downloads.length, 0)
  // A disappearing pending count alone does not mean the bytes are saved.
  // Hold the first read in flight, reload offline and check the queue on return.
  phase('interrupted manual attachment download')
  const reading = (url) => url.origin === origin && url.pathname.endsWith('/sync/read')
  let started = false
  const gate = Promise.withResolvers()
  const holdRead = async (route) => {
    started = true
    await gate.promise
    await route.abort('aborted').catch(() => {})
  }
  const progress = second.getByRole('progressbar', { name: 'Attachment download' })
  await second.route(reading, holdRead, { times: 1 })
  try {
    await button(second, 'Save all offline').click()
    await expect.poll(() => started).toBe(true)
    await expect(progress).toBeVisible()
    await second.context().setOffline(true)
    await second.reload()
  } finally {
    gate.resolve()
    await second.unroute(reading, holdRead)
  }
  await button(second, 'Sync activity').click()
  await expect(second.locator('main')).toContainText('2 online-only attachments')
  await button(second.locator('footer'), 'Export vault').click()
  await expect(
    second.locator('[role=alert]').filter({ hasText: 'Download online-only attachments' }),
  ).toBeVisible()
  await button(second, 'Dismiss error').click()
  assert.equal(downloads.length, 0)
  phase('retry and verify attachment downloads before going offline')
  await second.context().setOffline(false)
  const reads = []
  second.on('response', (res) => {
    if (reading(new URL(res.url())) && res.ok()) reads.push(Number(res.headers()['content-length']))
  })
  await button(second, 'Save all offline').click()
  await expect.poll(() => reads.length).toBe(2)
  await expect(progress).toHaveCount(0)
  await expect(second.locator('main')).not.toContainText('online-only attachment')
  assert.deepEqual(
    reads.sort((a, b) => a - b),
    [0, assetBytes],
  )
  await second.context().setOffline(true)
  await second.reload()
  assert.equal(await second.evaluate(() => navigator.onLine), false)
  phase('offline backup of the independently downloaded copy')
  await compareExport(second, files)
  assert.equal(downloads.length, 1)
  assert.equal(acceptedParts.length, 3)
  assert.equal((await disk()).length, files.size)
  console.log(
    'Verified three upload chunks. A second browser refused an incomplete ZIP, downloaded both attachments and exported all bytes offline.',
  )
}
