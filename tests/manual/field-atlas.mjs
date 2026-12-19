// Rehearse the public sample and backup instructions using a trusted, local static release.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname } from 'node:path'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { chromium, webkit, expect as pw } from '@playwright/test'
import { contentTypes } from '../../scripts/local-http.mjs'
import { button, dialog, editor, fits } from '../e2e/steps.ts'

const [archive, expected, ...extra] = process.argv.slice(2)
assert(
  archive && /^[0-9a-f]{64}$/.test(expected) && !extra.length,
  'Pass the static website ZIP and its independently trusted SHA-256.',
)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const expect = pw.configure({ timeout: 25000 })
const target = 'Field notes/Wetland survey.md'
const addition = '\nField atlas · viewed offline · 水草\n'
const source = await readFile(archive)
assert.equal(sha(source), expected, 'Unrecognised website. Nothing has been served.')
const sample = await readFile(new URL('../../docs/screenshots/Field-atlas.zip', import.meta.url))
async function unpack(bytes) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })
  try {
    const files = new Map()
    for (const part of await reader.getEntries()) {
      const name = part.filename
      assert(!part.encrypted && !part.symlink && !files.has(name))
      assert(!name.startsWith('/') && !name.includes('\\') && !name.split('/').includes('..'))
      const data = part.directory
        ? Buffer.alloc(0)
        : Buffer.from(
            await part.getData(new Uint8ArrayWriter(), {
              checkSignature: true,
              checkOverlappingEntry: true,
            }),
          )
      files.set(name, data)
    }
    return files
  } finally {
    await reader.close()
  }
}
async function inventory(buffer) {
  const files = await unpack(buffer)
  const manifest = JSON.parse(files.get('.vault/manifest.json').toString())
  files.delete('.vault/manifest.json')
  assert.equal(manifest.version, 1)
  assert.equal(files.size, 61)
  const expected = new Set(files.keys())
  for (const item of manifest.files) {
    const key = files.has(item.path) ? item.path : item.path + '/'
    assert(expected.delete(key))
    assert.equal(sha(files.get(key)), item.sha256, key)
  }
  assert.equal(expected.size, 0)
  return files
}
const original = await inventory(sample)
assert.equal([...original.keys()].filter((name) => name.endsWith('.md')).length, 48)
assert(original.has('Maps/Overview.canvas') && original.has('Attachments/Readings.csv'))
const changed = new Map(original).set(
  target,
  Buffer.concat([original.get(target), Buffer.from(addition)]),
)
const bundle = await unpack(source)
const edition = bundle.has('accounts/_headers') ? 'accounts' : 'site-only'
const assets = new Map()
for (const [path, body] of bundle) {
  if (!path.startsWith(edition + '/')) continue
  const file = path.slice(edition.length)
  const type = contentTypes[extname(file)]
  if (type) assets.set(file.replace(/\/index\.html$/, '/'), { body, type })
}
assert.equal(JSON.parse(assets.get('/availability.json').body).storage, 'local')
const policy = bundle
  .get(edition + '/_headers')
  .toString()
  .match(/Content-Security-Policy: ([^\r\n]+)/)[1]
const samplePath = '/welcome/media/Field-atlas.zip'
assert.equal(sha(assets.get(samplePath).body), sha(sample))

async function attempt(engine, touch, paste = false) {
  const viewport = touch ? { width: 390, height: 844 } : { width: 1366, height: 768 }
  const browser = await engine.launch()
  let host
  const server = createServer((req, res) => {
    if (req.headers.host !== host || req.method !== 'GET') return res.writeHead(400).end()
    const path = req.url.split('?')[0]
    const file = assets.get(path)
    if (!file) return res.writeHead(404).end()
    if (path === samplePath)
      res.setHeader('Content-Disposition', 'attachment; filename="Field-atlas.zip"')
    res.writeHead(200, {
      'Content-Type': file.type,
      'Content-Length': file.body.length,
      'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    })
    res.end(file.body)
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    host = '127.0.0.1:' + server.address().port
    const ctx = await browser.newContext({
      viewport,
      hasTouch: touch,
      isMobile: touch,
      acceptDownloads: true,
      reducedMotion: 'reduce',
    })
    const page = await ctx.newPage()
    const faults = []
    page.on('pageerror', (error) => faults.push(error.name))
    page.setDefaultTimeout(25000)
    const press = async (control) => (touch ? control.tap() : control.click())
    const activate = (name, within = page) => press(button(within, name))
    const download = async (control) => {
      const file = page.waitForEvent('download')
      await press(control)
      return readFile(await (await file).path())
    }
    const restore = async (data, name) => {
      await activate('Import an existing vault')
      const file = page.waitForEvent('filechooser')
      await activate('Choose ZIP', dialog(page))
      await (
        await file
      ).setFiles({ name: 'Field-atlas.zip', mimeType: 'application/zip', buffer: data })
      await expect(dialog(page)).toContainText('Backup verified')
      await expect(dialog(page)).toContainText('48 notes')
      await page.getByLabel('Vault name').fill(name)
      await page.getByLabel('Ask this browser to keep local data').uncheck()
      await activate('Import as new vault', dialog(page))
      await expect(dialog(page)).toHaveCount(0)
      await expect(button(page, 'Search')).toBeVisible()
      await fits(page)
    }
    const open = async () => {
      await activate('Search')
      await page.getByLabel('Search notes', { exact: true }).fill('file:"Wetland survey"')
      const hits = page.locator('main .hits')
      await expect(hits.locator('b')).toHaveText(['Wetland survey'])
      await press(hits.locator('button'))
      await activate('Read')
      await expect(page.locator('.prose')).toContainText('The waterline has fallen')
    }
    const backup = async () => {
      if (touch) await activate('More')
      const zip = await download(button(touch ? dialog(page) : page.locator('footer'), 'Export vault'))
      const files = await inventory(zip)
      assert.equal(files.size, changed.size)
      for (const [name, data] of changed) assert.equal(sha(files.get(name)), sha(data), name)
      return zip
    }
    const switcher = async () => {
      if (touch) await activate('More')
      await activate(touch ? 'Switch vault' : 'Vaults')
      await expect(dialog(page)).toContainText('Add or import a vault')
    }
    await page.goto('http://' + host + '/')
    const actual = await download(page.getByRole('link', { name: 'Try the sample vault' }))
    assert.equal(sha(actual), sha(sample))
    await press(page.locator('a.cta[href="/app/"]:visible').first())
    await expect(page).toHaveURL('http://' + host + '/app/')
    await expect(page.getByText('Ready offline', { exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    await ctx.setOffline(true)
    server.close()
    server.closeAllConnections()
    await page.reload()
    assert(!(await page.evaluate(() => navigator.onLine)))
    await restore(actual, 'Walk one')
    await open()
    await activate('Source')
    await expect(editor(page)).toContainText('project_code: NE-27')
    await press(editor(page))
    await page.keyboard.press('Control+End')
    if (paste) {
      await editor(page).evaluate((element, value) => {
        const data = new DataTransfer()
        data.setData('text/plain', value)
        element.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: data,
            cancelable: true,
            bubbles: true,
          }),
        )
      }, addition)
    } else {
      await page.keyboard.press('Enter')
      await page.keyboard.insertText(addition.trim())
      await page.keyboard.press('Enter')
    }
    await page.keyboard.press('Control+s')
    await expect(page.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
    if (touch && (await button(page, 'Done typing').isVisible())) await activate('Done typing')
    await page.reload()
    await open()
    await expect(page.locator('.prose')).toContainText(addition.trim())
    const edited = await backup()
    await switcher()
    await activate('Add or import a vault', dialog(page))
    await restore(edited, 'Walk two')
    await open()
    await expect(page.locator('.prose')).toContainText(addition.trim())
    await backup()
    await switcher()
    await expect(button(dialog(page), 'Walk one')).toBeVisible()
    await expect(button(dialog(page), 'Walk two')).toBeVisible()
    await fits(page)
    assert.deepEqual(faults, [])
    console.log(
      engine.name(),
      browser.version(),
      viewport.width + 'x' + viewport.height,
      paste ? 'synthetic multiline paste' : touch ? 'touch' : 'mouse',
      'passed. Both offline exports matched all 61 sample paths and the edit.',
    )
  } finally {
    if (server.listening) {
      server.close()
      server.closeAllConnections()
    }
    await browser.close()
  }
}
for (const engine of [chromium, webkit]) {
  await attempt(engine, false)
  await attempt(engine, true)
  await attempt(engine, false, true)
}
