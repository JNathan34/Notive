// Exercise the transition between two real static exports, including changed
// chunk names, without touching DNS, the live service or the user's profile.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, expect as assertions } from '@playwright/test'
import { readZip } from '../packages/storage/archive.ts'
import { button, dialog, editor, note } from '../tests/e2e/steps.ts'

const expect = assertions.configure({ timeout: 20000 })
const mime = {
  css: 'text/css',
  html: 'text/html',
  js: 'application/javascript',
  mjs: 'application/javascript',
  png: 'image/png',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain',
}
async function inventory(root) {
  // Take only the public shell. Do not expose the root as a general file server.
  const dir = await realpath(root)
  const files = new Map()
  for (const folder of ['', 'app/', 'assets/']) {
    for (const item of await readdir(join(dir, folder), { withFileTypes: true })) {
      if (!item.isFile() || !/^[\w.-]+$/.test(item.name)) continue
      const type = mime[item.name.split('.').at(-1)]
      if (!type) continue
      const path = join(dir, folder, item.name)
      if ((await realpath(path)) !== path) throw Error('Linked asset')
      const key = ('/' + folder + item.name).replace(/index\.html$/, '')
      files.set(key, { bytes: await readFile(path), type })
    }
  }
  const availability = JSON.parse(files.get('/availability.json').bytes)
  if (availability.storage === 'broker') {
    assert.deepEqual(availability, { storage: 'broker', accounts: 'passkey' })
  } else {
    assert.equal(availability.storage, 'local')
  }
  const name = files
    .get('/sw.js')
    .bytes.toString()
    .match(/const NAME = '(folio-shell-[a-f0-9]+)'/)?.[1]
  const entry = files
    .get('/app/')
    .bytes.toString()
    .match(/src="(\/assets\/[\w.-]+\.js)"/)?.[1]
  assert.ok(name && entry && files.has(entry))
  const paths = JSON.parse(
    files
      .get('/sw.js')
      .bytes.toString()
      .match(/^const FILES = (\[.*\])$/m)[1],
  )
  for (const path of paths) assert.ok(files.has(path), 'Missing precached file ' + path)
  return { files, name, entry, storage: availability.storage }
}

const [oldPath, newPath, channel] = process.argv.slice(2)
if (channel && channel !== 'chrome') throw Error('Optional browser is chrome.')
if (!oldPath) throw Error('Provide the previous trusted static export and optionally its replacement.')
const previous = await inventory(resolve(oldPath))
const replacement = await inventory(
  resolve(newPath || join(import.meta.dirname, '.wrangler/site-only')),
)
assert.equal(previous.storage, replacement.storage, 'Use the same storage mode on both sides.')
assert.notEqual(previous.name, replacement.name, 'Use two different static versions.')
let current = previous
let origin
const misses = []
const server = createServer((req, res) => {
  if (req.method !== 'GET' || 'http://' + req.headers.host !== origin) return res.writeHead(400).end()
  const item = current.files.get(req.url.split('?')[0])
  if (!item) {
    if (req.url.startsWith('/assets/')) misses.push(req.url)
    return res.writeHead(404).end()
  }
  res.writeHead(200, { 'Content-Type': item.type, 'Cache-Control': 'no-cache' })
  res.end(item.bytes)
})
const cacheNames = (page) =>
  page.evaluate(async () => (await caches.keys()).filter((x) => x.startsWith('folio-shell-')))
const profile = await mkdtemp(join(tmpdir(), 'notive-upgrade-'))
const value = 'Saved across builds — Genève 旅'
const open = async (offline = false) =>
  chromium.launchPersistentContext(profile, {
    channel,
    headless: true,
    acceptDownloads: true,
    offline,
    viewport: { width: 1320, height: 850 },
    args: ['--disable-background-networking', '--no-default-browser-check'],
  })
let ctx
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  ctx = await open()
  const page = ctx.pages()[0]
  await page.goto(origin + '/app/')
  await page.getByText('Ready offline', { exact: true }).waitFor()
  assert.deepEqual(await cacheNames(page), [previous.name])
  await expect(page.locator('script[type="module"][src]')).toHaveAttribute('src', previous.entry)
  await button(page, 'Create a local vault').click()
  await page.getByLabel('Vault name').fill('Before upgrade')
  await page.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(page), 'Create vault').click()
  await note(page, 'Field log', value)
  const second = await ctx.newPage()
  await second.goto(origin + '/app/')
  await button(second, 'Settings').click()
  current = replacement
  await button(second, 'Check for updates').click()
  await expect(second.locator('.updateNotice')).toContainText('An update is ready.')
  await expect(page.locator('.updateNotice')).toContainText('An update is ready.')
  assert.deepEqual((await cacheNames(page)).sort(), [previous.name, replacement.name].sort())
  await second.close()
  // The origin now serves only new files. A lazy view in the old window must
  // still open from the previous cache while the replacement worker waits.
  await button(page, 'Graph').click()
  await expect(page.locator('.legend')).toContainText('2 nodes')
  assert.ok(
    await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting),
  )
  await button(page.locator('.treeScroll'), 'Field log').click()
  await expect(editor(page)).toContainText(value)
  await button(page.locator('.treeScroll'), 'Getting started').click()
  await expect(page.locator('.breadcrumb')).toContainText('Getting started')
  await ctx.close()
  ctx = undefined
  await new Promise((done) => server.close(done))
  ctx = await open(true)
  const restored = ctx.pages()[0]
  await restored.goto(origin + '/app/')
  await expect.poll(() => cacheNames(restored)).toEqual([replacement.name])
  assert.equal(await restored.evaluate(() => navigator.onLine), false)
  await expect(restored.locator('script[type="module"][src]')).toHaveAttribute('src', replacement.entry)
  await button(restored, 'Search').click()
  const field = restored.getByLabel('Search notes', { exact: true })
  await field.fill('file:"Getting started"')
  await expect(restored.locator('main .hits b')).toHaveText(['Getting started'])
  await field.fill('file:"Field log"')
  await field.press('Enter')
  await expect(restored.locator('.breadcrumb')).toContainText('Field log')
  await expect(editor(restored)).toContainText(value)
  const download = restored.waitForEvent('download')
  await button(restored.locator('footer'), 'Export vault').click()
  const zip = await readZip(new Blob([await readFile(await (await download).path())]))
  assert.equal(zip.verified, true)
  assert.equal(zip.items.find((x) => x.file.path === 'Field log.md').file.text, value)
  assert.deepEqual(misses, [])
  console.log(
    (channel || 'chromium') +
      ' ' +
      ctx.browser().version() +
      ': verified two-window upgrade from ' +
      previous.name +
      ' to ' +
      replacement.name +
      ', old lazy views, offline activation, rapid search and ZIP bytes.',
  )
} finally {
  await ctx?.close()
  if (server.listening) await new Promise((done) => server.close(done))
  await rm(profile, { force: true, recursive: true, maxRetries: 5 })
}
