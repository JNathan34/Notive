// Exercise the exact staged web build in a touch browser with a fake native transport.
// This covers the bridge contract only. DeviceChecks runs the real Android plugins.
import './stage.mjs'
import { parseArgs } from 'node:util'
import { openPackage } from './checked-package.mjs'
import { checkResizing } from './resizing.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { chromium, expect } from '@playwright/test'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'

const root = resolve(import.meta.dirname, '../dist')
const { values } = parseArgs({
  options: { apk: { type: 'string' }, store: { type: 'boolean', default: false } },
})
let checked
const bundled = 'https://notive.localhost'
const server = 'https://synthetic.example'
const ticket = 't'.repeat(43),
  proof = 'p'.repeat(43),
  token = 's'.repeat(43)
const browser = await chromium.launch()
const errors = []
const marker = 'Offline notebook 早'
const edit = 'Saved without a network 456'
const sample = randomBytes(442368)
let paired = false
let launched = false
let authenticated = false
let exported
let transfer
const picker = Promise.withResolvers()

async function device(offline) {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 760 },
    isMobile: true,
    hasTouch: true,
  })
  ctx.setDefaultTimeout(12000)
  const page = await ctx.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (entry) => {
    if (entry.type() === 'error') errors.push(entry.text().slice(0, 240))
  })
  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (
      url.origin === bundled &&
      (/^\/(?:assets\/|brand\/)?[a-zA-Z0-9_][\w.-]*$/.test(url.pathname) || url.pathname === '/') &&
      !url.search &&
      !url.hash &&
      !url.pathname.endsWith('sw.js')
    ) {
      const path = resolve(
        checked?.root ?? root,
        url.pathname === '/' ? 'index.html' : url.pathname.slice(1),
      )
      return route.fulfill({ path, status: 200 })
    }
    if (!offline && url.origin === server) {
      const headers = {
        'access-control-allow-origin': bundled,
        'access-control-allow-methods': 'GET, POST',
        'access-control-allow-headers': 'authorization, content-type, x-folio-client',
      }
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      const auth = request.headers().authorization
      const respond = (json) => route.fulfill({ status: 200, headers, json })
      if (url.pathname === '/api/v1/setup') {
        if (auth) {
          assert.equal(auth, 'Bearer ' + token)
          authenticated = true
        }
        return respond({
          needsSetup: false,
          hosted: false,
          available: ['server'],
          ...(auth ? { user: 'Review', linked: ['server'] } : {}),
        })
      }
      if (url.pathname === '/api/v1/auth/device/start') {
        assert.deepEqual(request.postDataJSON(), { provider: 'server' })
        assert.equal(auth, undefined)
        return respond({ ticket, proof, code: '24538076', expires: Date.now() + 600000 })
      }
      if (url.pathname === '/api/v1/auth/device/poll') {
        assert.deepEqual(request.postDataJSON(), { ticket, proof })
        assert.equal(auth, undefined)
        return respond({ state: 'approved', token, expires: Date.now() + 43200000 })
      }
      if (url.pathname === '/api/v1/vaults' && auth === 'Bearer ' + token)
        return respond({ vaults: [{ id: 'synthetic', name: 'Test vault' }] })
    }
    errors.push('Unexpected request to ' + url.origin + url.pathname)
    return route.abort()
  })
  let bars
  await page.exposeFunction('syntheticTransport', async (name, method, options) => {
    if (name === 'SystemBars' && method === 'setStyle') {
      bars = options.style
      return {}
    }
    assert.equal(name, 'VaultDevice')
    switch (method) {
      case 'exportStart':
        assert(!transfer)
        transfer = { name: options.name, expected: options.size, bytes: Buffer.alloc(0), chunks: [] }
        return { id: 'test' }
      case 'exportChunk':
        assert.equal(options.id, 'test')
        assert.equal(options.offset, transfer.bytes.length)
        if (checked) transfer.chunks.push(options.offset + ' ' + options.data)
        transfer.bytes = Buffer.concat([transfer.bytes, Buffer.from(options.data, 'base64')])
        return {}
      case 'exportFinish':
        assert.equal(options.id, 'test')
        assert.equal(transfer.bytes.length, transfer.expected)
        if (checked) transfer.bytes = await checked.publish(transfer)
        exported = transfer
        transfer = undefined
        await picker.promise
        return {}
      case 'getSession':
        assert.equal(options.origin, server)
        return paired ? { token } : {}
      case 'setSession':
        assert.equal(options.origin, server)
        assert.equal(options.token, token)
        paired = true
        return {}
      case 'openExternal':
        assert.deepEqual(options, { url: server + '/pair/#' + ticket })
        launched = true
        return {}
      default:
        throw Error('Unexpected native call')
    }
  })
  await page.addInitScript(() => {
    window.Capacitor = {
      getPlatform: () => 'android',
      nativePromise: (...args) => window.syntheticTransport(...args),
    }
  })
  await ctx.setOffline(offline)
  await page.goto(bundled)
  await expect(page.locator('html')).toHaveAttribute('data-mobile', 'android')
  return {
    page,
    ctx,
    bars: () => bars,
    button: (name) => page.getByRole('button', { name, exact: true }),
  }
}

async function verifyExport() {
  await expect.poll(() => !!exported, { timeout: 20000 }).toBe(true)
  assert(exported.name.endsWith('.zip') && exported.name.includes(marker))
  const archive = new ZipReader(new Uint8ArrayReader(exported.bytes))
  try {
    const entries = await archive.getEntries()
    const entry = (suffix) => entries.find((item) => item.filename.endsWith(suffix))
    assert(entry('.vault/manifest.json'))
    const markdown = Buffer.from(
      await entry('Getting started.md').getData(new Uint8ArrayWriter()),
    ).toString()
    assert(markdown.includes(edit) && markdown.includes(marker))
    assert(!markdown.includes('synthetic.example'))
    assert.deepEqual(Buffer.from(await entry('Field 早.bin').getData(new Uint8ArrayWriter())), sample)
  } finally {
    await archive.close()
  }
}

try {
  if (values.apk !== undefined) checked = await openPackage(values.apk, root)
  const first = await device(true)
  assert.equal(await first.page.evaluate(() => navigator.onLine), false)
  await expect.poll(first.bars).toBe('LIGHT')
  await first.button('Use dark mode').tap()
  await expect.poll(first.bars).toBe('DARK')
  await first.button('Use light mode').tap()
  await expect.poll(first.bars).toBe('LIGHT')
  const back = () =>
    first.page.evaluate(() => window.dispatchEvent(new Event('notive-back', { cancelable: true })))
  assert.equal(await back(), true)
  await first.button('Create a local vault').tap()
  await expect(first.page.getByRole('dialog')).toBeVisible()
  assert.equal(await back(), false)
  await expect(first.page.getByRole('dialog')).toHaveCount(0)
  await first.button('Create a local vault').tap()
  await first.page.getByLabel('Vault name').fill(marker)
  assert.equal(await back(), false)
  await expect(first.page.getByLabel('Vault name')).toHaveValue(marker)
  await first.button('Create vault').tap()
  await expect(first.page.locator('.prose')).toContainText(marker)
  await first.button('Edit').tap()
  const editor = first.page.locator('.cm-content')
  const insertion = editor.locator('.cm-line').nth(1)
  await expect(insertion).toHaveText('')
  await insertion.tap({ position: { x: 10, y: 8 } })
  await expect(editor).toBeFocused()
  await first.page.keyboard.type(edit, { delay: 25 })
  await expect(editor).toContainText(edit)
  await expect(first.page.locator('[data-native-pending=true]')).toHaveCount(0)
  await first.button('Read').tap()
  await expect(first.page.locator('.prose')).toContainText(edit)
  await expect(first.page.locator('.prose')).toContainText(marker)
  await first.page.reload()
  await expect(first.page.locator('.prose')).toContainText(edit)
  await first.button('Edit').tap()
  const picked = first.page.waitForEvent('filechooser')
  await first.button('Attach files').tap()
  await (
    await picked
  ).setFiles({ name: 'Field 早.bin', mimeType: 'application/octet-stream', buffer: sample })
  await expect(editor).toContainText('Field 早.bin')
  await first.button('Read').tap()
  await first.button('More').tap()
  await first.button('Export vault').tap()
  await verifyExport()
  assert.equal(await back(), false)
  picker.resolve()
  await expect.poll(back).toBe(true)
  await expect(first.page.getByText(/ZIP verified\./)).toBeVisible()
  await first.button('More').tap()
  await first.button('Switch vault').tap()
  await first.button('Add or import a vault').tap()
  await first.button('Import an existing vault').tap()
  const zipPicker = first.page.waitForEvent('filechooser')
  await first.button('Choose ZIP').tap()
  await (
    await zipPicker
  ).setFiles({ name: 'Notebook 早.zip', mimeType: 'application/zip', buffer: exported.bytes })
  await expect(first.page.getByText('Backup verified')).toBeVisible()
  await expect(first.page.getByLabel('Vault name')).toHaveValue('Notebook 早')
  await first.button('Import as new vault').tap()
  await expect(first.page.locator('.prose')).toContainText(edit)
  await expect(first.page.locator('.prose')).toContainText(marker)
  await first.page.reload()
  await expect(first.page.locator('.prose')).toContainText(edit)
  await first.button('Source').tap()
  await expect(editor).toContainText('Field 早.bin')
  await first.button('Read').tap()
  await expect(first.page.locator('.prose')).toContainText(marker)
  console.log(
    'Reopened the restored ZIP beside the original vault and checked its Markdown and attachment link.',
  )
  if (values.store) {
    // Exercise the capture sequence without producing any browser screenshots.
    const script = new URL('../android/app/src/androidTest/assets/play-story.js', import.meta.url)
    await first.page.evaluate(await readFile(script, 'utf8'))
    for (const expected of ['01-journal', '02-graph', '03-search', '04-tasks', 'done']) {
      await first.page.waitForFunction(() => window.notiveFrame !== 'waiting', undefined, {
        timeout: 90000,
      })
      const state = await first.page.evaluate(() => window.notiveFrame)
      assert.equal(state, expected)
      console.log('Capture sequence checked ' + state)
      if (state !== 'done') {
        await first.page.evaluate(() => {
          window.notiveFrame = 'continue'
        })
        await first.page.waitForFunction(() => window.notiveFrame !== 'continue')
      }
    }
  }
  await first.ctx.close()
  console.log(
    'Staged app saved offline, reopened and exported a verified ZIP with a binary attachment.',
  )

  const restored = await device(true)
  await restored.button('Import an existing vault').tap()
  const selected = restored.page.waitForEvent('filechooser')
  await restored.button('Choose ZIP').tap()
  await (
    await selected
  ).setFiles({ name: exported.name, mimeType: 'application/zip', buffer: exported.bytes })
  await expect(restored.page.getByText('Backup verified')).toBeVisible()
  await restored.button('Import as new vault').tap()
  await expect(restored.page.locator('.prose')).toContainText(edit)
  await restored.page.reload()
  await expect(restored.page.locator('.prose')).toContainText(edit)
  assert(await restored.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await restored.button('More').tap()
  await restored.button('Settings').tap()
  await restored.button('Third-party notices').tap()
  const notices = restored.page.getByRole('dialog', { name: 'Third-party notices' })
  const text = notices.getByRole('region', { name: 'Licence text' })
  await expect(text).toContainText('Notive · Third-party notices')
  await notices
    .getByRole('combobox', { name: 'Component' })
    .selectOption({ label: 'Android runtime licences' })
  const visible = await text.textContent()
  for (const name of ['@capacitor/core', '@capacitor/android']) {
    const folder = resolve(root, '../node_modules', name)
    const pkg = JSON.parse(await readFile(resolve(folder, 'package.json'), 'utf8'))
    const license = await readFile(resolve(folder, 'LICENSE'), 'utf8')
    assert(visible.includes(name + ' ' + pkg.version + ' (' + pkg.license + ')\n\n' + license))
  }
  assert.equal(await restored.page.evaluate(() => navigator.onLine), false)
  console.log(
    'Settings displayed the packaged web notices and both full Android runtime licences offline.',
  )
  await notices.getByRole('button', { name: 'Close', exact: true }).tap()
  await expect(notices).toHaveCount(0)
  await checkResizing(restored)
  await restored.ctx.close()
  console.log('Fresh simulated profile imported and reopened the same ZIP while offline.')

  const connected = await device(false)
  await connected.button('Self-hosted server').tap()
  await connected.page.getByLabel('Server address').fill(server)
  await connected.button('Connect').tap()
  await expect(connected.page.getByLabel('Sign-in code')).toHaveText('2453 8076')
  await expect.poll(() => launched).toBe(true)
  await connected.page.evaluate(() => window.dispatchEvent(new Event('notive-resume')))
  await expect(connected.page.getByText('Test vault')).toBeVisible({ timeout: 10000 })
  assert(paired && authenticated)
  await connected.ctx.close()
  assert.deepEqual(errors, [])
  console.log(
    'Synthetic pairing sent only a ticket to the browser, stored an app session and resumed with it.',
  )
} catch (error) {
  if (errors.length) console.error(errors)
  throw error
} finally {
  try {
    await browser.close()
  } finally {
    await checked?.close()
  }
}
