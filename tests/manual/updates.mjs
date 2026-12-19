// Exercise the built renderer on loopback, with disposable native bridges.
// Replace only the public trust pin and test hostname in memory. No owner
// credential, installer process, real API or outside account is used.
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { chromium, expect as assertions } from '@playwright/test'
import { signedText, updateFile, toHex } from '../../packages/security/updates.ts'
import { sha } from '../../packages/core/bytes.ts'
import { brand } from '../../packages/ui/brand.ts'
import { button, dialog, fits } from '../e2e/steps.ts'
const expect = assertions.configure({ timeout: 10000 })
const root = resolve(import.meta.dirname, '../..')
const app = join(root, 'apps/web/dist')
const pin = (await readFile(join(root, 'packages/security/update-public.txt'), 'utf8')).trim()
assert.match(pin, /^[a-f0-9]{768}$/)
const pair = generateKeyPairSync('rsa', { modulusLength: 3072 })
const key = Buffer.from(pair.publicKey.export({ format: 'jwk' }).n, 'base64url').toString('hex')
const bytes = Buffer.alloc(575000, 17)
const hash = await sha(bytes)
function make(target, delivery) {
  const play = delivery === 'play'
  const release = {
    target,
    version: '0.2.0',
    build: 3,
    delivery,
    size: play ? 0 : bytes.length,
    sha256: play ? '0'.repeat(64) : hash,
    notes: 'Offline search improvements and clearer image previews. 旅',
  }
  const signature = sign('sha256', Buffer.from(signedText(release)), pair.privateKey).toString('hex')
  return { release, signature }
}
let record,
  mode = 'good',
  requests = 0
const problems = []
const assets = new Map()
const types = {
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  png: 'image/png',
  ico: 'image/x-icon',
  html: 'text/html',
  webmanifest: 'application/manifest+json',
}
const server = createServer((req, res) => {
  const path = req.url
  if (req.method !== 'GET' || req.headers.host !== new URL(origin).host) {
    res.writeHead(404).end()
    return
  }
  if (path.startsWith('/updates/')) {
    if (req.headers.cookie || req.headers.authorization || req.headers.referer)
      problems.push('Update check was not anonymous.')
    const item = record?.release
    if (path === '/updates/v1/' + (item?.target ?? record?.target) + '.json') {
      requests++
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(record))
    } else if (
      item?.delivery === 'direct' &&
      path === '/updates/v1/' + item.build + '/' + updateFile(item)
    ) {
      res.setHeader('Content-Type', 'application/octet-stream')
      if (mode === 'stall') {
        res.write(bytes.subarray(0, 4096))
        const timeout = setTimeout(() => res.end(), 15000)
        res.on('close', () => clearTimeout(timeout))
      } else res.end(mode === 'altered' ? Buffer.alloc(bytes.length) : bytes)
    } else {
      problems.push('Unexpected update URL.')
      res.writeHead(404).end()
    }
    return
  }
  const asset = assets.get(path)
  if (!asset) {
    res.writeHead(404).end()
    return
  }
  res.setHeader('Content-Type', asset.type)
  res.end(asset.bytes)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const screenshots = process.argv[2]
const require = createRequire(import.meta.url)
const browser = await chromium.launch({
  args: ['--disable-background-networking', '--proxy-server=http://127.0.0.1:1'],
})
try {
  let substituted = false
  for (const folder of ['', 'assets/']) {
    for (const file of await readdir(join(app, folder), { withFileTypes: true })) {
      const type = types[file.name.split('.').at(-1)]
      if (!file.isFile() || !type) continue
      let data = await readFile(join(app, folder, file.name))
      if (type === 'text/javascript') {
        const js = data.toString()
        if (js.includes(pin)) substituted = true
        data = Buffer.from(js.replaceAll(pin, key).replaceAll(brand.hostedOrigin, origin))
      }
      assets.set(file.name === 'index.html' ? '/' : '/' + folder + file.name, { type, bytes: data })
    }
  }
  assert(substituted, 'Build the current web client before checking updates.')
  for (const [target, delivery, width, height, scheme] of [
    ['windows-x64', 'private', 1360, 850, 'light'],
    ['windows-x64', 'direct', 510, 480, 'dark'],
    ['android-review', 'private', 360, 740, 'dark'],
    ['android-review', 'direct', 740, 360, 'light'],
    ['android-play', 'play', 320, 640, 'light'],
  ]) {
    const real = make(target, delivery)
    record = real
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width, height },
      colorScheme: scheme,
      serviceWorkers: 'block',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => problems.push(e.name))
    await page.addInitScript(
      ({ target }) => {
        window.calls = []
        const installed = { target, version: '0.1.0', build: 2 }
        if (target.startsWith('windows-')) {
          window.__TAURI__ = {
            core: {
              invoke: async (name, body, options) => {
                if (name === 'update_info') return installed
                if (name === 'install_update') {
                  window.calls.push({
                    name,
                    size: body.length,
                    headers: options.headers,
                    all: body.every((b) => b === 17),
                  })
                  return 'cancelled'
                }
                if (name === 'window_appearance') return
                throw Error('Unexpected Windows call')
              },
            },
          }
        } else {
          window.NotiveMobile = {
            platform: 'android',
            updateInfo: async () => installed,
            applyUpdate: async (text, signature, data) => {
              window.calls.push({
                name: 'android',
                text,
                signature,
                size: data.length,
                all: data.every((b) => b === 17),
              })
              return window.calls.length === 1 ? 'settings' : 'opened'
            },
            openStore: async () => {
              window.calls.push({ name: 'play' })
            },
          }
        }
      },
      { target },
    )
    await context.addCookies([{ url: origin, name: 'anonymous-fixture', value: 'discard' }])
    const initial = requests
    await page.goto('/')
    const panel = dialog(page)
    const updates = button(page, 'Updates')
    await expect(updates).toBeVisible()
    await fits(page)
    assert.equal(requests, initial)
    await updates.click()
    await expect(panel).toContainText('A verified update is available.')
    await expect(panel).toContainText('0.1.0 · build 2')
    await expect(panel).toContainText('0.2.0 · build 3')
    await expect(panel).toContainText(real.release.notes)
    assert.equal(requests, initial + 1)
    await fits(page)
    assert(
      await panel.evaluate(
        (node) =>
          node.scrollWidth <= node.clientWidth &&
          node.querySelector('.dialogBody').scrollWidth <=
            node.querySelector('.dialogBody').clientWidth,
      ),
    )
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
    const violations = await page.evaluate(async () =>
      (await window.axe.run(document.querySelector('dialog'))).violations.map((v) => [
        v.id,
        v.nodes[0].target,
      ]),
    )
    assert.deepEqual(violations, [])
    if (screenshots)
      await page.screenshot({ path: join(screenshots, 'update-' + target + '-' + delivery + '.png') })
    const auto = panel.getByRole('checkbox')
    await expect(auto).not.toBeChecked()
    await auto.check()
    const files = (contents) => ({
      name: updateFile(real.release),
      mimeType: 'application/octet-stream',
      buffer: contents,
    })
    const choose = panel.locator('input[type=file]')
    const install = button(
      panel,
      delivery === 'play'
        ? 'Open Google Play'
        : target === 'android-review'
          ? 'Install update'
          : 'Install and restart',
    )

    if (delivery === 'private') {
      record = { release: { ...real.release, notes: 'Untrusted text' }, signature: real.signature }
      await button(panel, 'Check again').click()
      await expect(panel.getByRole('alert')).toContainText('could not be verified')
      await expect(panel).not.toContainText('Untrusted text')
      record = real
      await context.setOffline(true)
      await button(panel, 'Check again').click()
      await expect(panel.getByRole('alert')).toContainText('Could not check')
      await expect(button(panel, 'Open offline update')).toBeVisible()
      const local = (entry) => ({
        name: target + '.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(entry)),
      })
      await choose.setInputFiles(local({ ...real, signature: 'a'.repeat(768) }))
      await expect(panel.getByRole('alert')).toContainText('could not be verified')
      await choose.setInputFiles(local(real))
      await expect(panel).toContainText('Verified offline record')
      await choose.setInputFiles(files(Buffer.alloc(bytes.length)))
      await expect(panel.getByRole('alert')).toContainText('could not be verified')
      await choose.setInputFiles(files(bytes))
    } else if (delivery === 'direct') {
      const download = button(panel, 'Download update')
      mode = 'stall'
      await download.click()
      await expect(panel.getByRole('progressbar')).toHaveAttribute('value', '4096')
      await button(panel, 'Cancel download').click()
      await expect(panel).toContainText('Download cancelled.')
      mode = 'altered'
      await download.click()
      await expect(panel.getByRole('alert')).toContainText('could not be verified')
      mode = 'good'
      await download.click()
    }
    await expect(install).toBeEnabled()
    await page.evaluate(() => (document.body.dataset.nativePending = 'true'))
    await expect(install).toBeDisabled()
    await expect(panel).toContainText('Wait for all saves')
    assert.deepEqual(await page.evaluate(() => window.calls), [])
    await page.evaluate(() => delete document.body.dataset.nativePending)
    await install.click()
    if (target === 'android-review') {
      await expect(panel).toContainText('Android needs permission')
      await install.click()
      await expect(panel).toContainText('Confirm the update')
    } else
      await expect(panel).toContainText(
        target === 'android-play' ? 'Check Google Play' : 'Update cancelled.',
      )
    const calls = await page.evaluate(() => window.calls)
    if (target === 'windows-x64') {
      assert.deepEqual(calls, [
        {
          name: 'install_update',
          size: bytes.length,
          all: true,
          headers: {
            'X-Notive-Record': toHex(new TextEncoder().encode(signedText(real.release))),
            'X-Notive-Signature': real.signature,
          },
        },
      ])
    } else if (target === 'android-review') {
      assert.deepEqual(
        calls,
        Array(2).fill({
          name: 'android',
          text: signedText(real.release),
          signature: real.signature,
          size: bytes.length,
          all: true,
        }),
      )
    } else assert.deepEqual(calls, [{ name: 'play' }])
    await context.setOffline(false)
    await button(panel, 'Close').click()
    await expect(panel).toHaveCount(0)
    if (target === 'windows-x64' && delivery === 'private') {
      const now = requests
      await page.reload()
      await expect(updates).toBeVisible()
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.waitForTimeout(350)
      assert.equal(requests, now)
      await page.evaluate(() => localStorage.setItem('notive:updates:last', '1'))
      await page.reload()
      await expect(updates).toBeVisible()
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await button(page, 'Review update').click()
      await expect(auto).toBeChecked()
      await auto.uncheck()
      await button(panel, 'Close').click()
      record = { status: 'unpublished', target }
      await button(page, 'Create a local vault').click()
      await page.getByLabel('Vault name').fill('Updating locally')
      await button(dialog(page), 'Create vault').click()
      await expect(page.locator('.prose')).toContainText('Updating locally')
      await button(page.locator('.rail'), 'Settings').click()
      await button(page, 'Check for updates').click()
      await expect(panel).toContainText('No update has been published')
      await expect(auto).not.toBeChecked()
      await button(panel, 'Close').click()
      await button(page.locator('.rail'), 'Files').click()
      await expect(page.locator('.prose')).toContainText('Updating locally')
    }
    await context.close()
    console.log(
      'PASS',
      target,
      delivery,
      width + 'x' + height,
      scheme,
      'verified update UI and native handoff contract',
    )
  }
  assert.deepEqual(problems, [])
} finally {
  await browser.close()
  server.close()
  server.closeAllConnections()
}
