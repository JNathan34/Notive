// Run after npm run build. No browser profiles, accounts or vaults are reused.
import { createServer as http, request } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, realpath, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { config } from '../apps/server/config.ts'
import { createServer } from '../apps/server/app.ts'
import { button, dialog, note } from '../tests/e2e/steps.ts'
import { readZip } from '../packages/storage/archive.ts'

const channel = process.argv[2] || 'chromium'
if (!['chromium', 'chrome', 'msedge'].includes(channel))
  throw Error('Choose chromium, chrome or msedge.')
// Edge 159 accepts installation in headless mode but times out opening the
// standalone app. Use the installed browser on a Windows desktop, with the
// same separate profile and launch assertions as the other channels.
const desktopEdge = channel === 'msedge' && process.platform === 'win32'
const folder = await realpath(await mkdtemp(join(tmpdir(), 'notive-install-')))
const profile = join(folder, 'browser')
const fixture = join(folder, 'server')
const file = await readFile('apps/web/dist/sw.js', 'utf8')
const marker = 'First offline entry — café 旅'
const testPass = randomUUID() + randomUUID()
let app,
  front,
  ctx,
  debuggerApi,
  port = 0,
  base = '',
  manifestId = '',
  installed = false
let version = 1,
  phase = 'hosting',
  compatibility = false,
  blocked = 0
const appConfig = () => config({ PUBLIC_ORIGIN: base, DATA_DIR: fixture, BACKUP_INTERVAL_HOURS: '0' })
async function start() {
  let dest
  front = http((req, res) => {
    if (!dest || req.headers.host !== '127.0.0.1:' + port || !req.url.startsWith('/'))
      return res.writeHead(403).end()
    if (req.url === '/sw.js' && version === 2) {
      // A controlled build ID change in the production worker. The bundle stays identical
      // so a request which crosses this boundary still addresses a real file.
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' })
      res.end(file.replace('folio-shell-', 'folio-shell-next-'))
      return
    }
    if (compatibility && req.url.includes('/sync/')) {
      // Same failure shape as a broker rejecting a pre-binding desktop/web client.
      blocked++
      res.writeHead(428, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(
        JSON.stringify({
          message: 'Update the app before syncing. Pending edits are safe on this device.',
        }),
      )
      return
    }
    const call = request(
      { host: '127.0.0.1', port: dest, method: req.method, path: req.url, headers: req.headers },
      (incoming) => {
        res.writeHead(incoming.statusCode, incoming.headers)
        incoming.pipe(res)
      },
    )
    call.on('error', () => res.destroy())
    req.pipe(call)
  })
  front.listen(port, '127.0.0.1')
  await once(front, 'listening')
  port = front.address().port
  base = 'http://127.0.0.1:' + port
  manifestId = base + '/'
  const settings = await appConfig()
  app = await createServer(settings)
  await app.listen({ host: '127.0.0.1', port: 0 })
  dest = app.server.address().port
  return settings
}
async function stop() {
  if (front?.listening) {
    const closed = once(front, 'close')
    front.close()
    front.closeAllConnections()
    await closed
  }
  if (app) {
    await app.close()
    app = undefined
  }
}
async function open(offline = false) {
  ctx = await chromium.launchPersistentContext(profile, {
    channel,
    headless: !desktopEdge,
    ...(desktopEdge && { chromiumSandbox: true }),
    viewport: null,
    acceptDownloads: true,
    args: [
      ...(desktopEdge ? ['--window-position=-12000,-12000', '--start-minimized'] : []),
      '--window-size=1370,910',
      '--no-default-browser-check',
      '--disable-background-networking',
    ],
  })
  ctx.setDefaultTimeout(15000)
  if (offline) await ctx.setOffline(true)
  debuggerApi = await ctx.browser().newBrowserCDPSession()
}
async function launch() {
  if (desktopEdge) {
    const state = await debuggerApi.send('PWA.getOsAppState', { manifestId })
    assert.ok(Array.isArray(state.fileHandlers))
  }
  const arrival = ctx.waitForEvent('page')
  const [{ targetId }, p] = await Promise.all([debuggerApi.send('PWA.launch', { manifestId }), arrival])
  await p.waitForURL(base + '/app/')
  await p.waitForFunction(() => matchMedia('(display-mode: standalone)').matches)
  await debuggerApi.send('Browser.setWindowBounds', {
    windowId: (await debuggerApi.send('Browser.getWindowForTarget', { targetId })).windowId,
    bounds: { width: 1320, height: 865, ...(desktopEdge && { left: -12000, top: -12000 }) },
  })
  await expect.poll(() => p.evaluate(() => innerWidth)).toBeGreaterThan(990)
  return p
}
async function shellCache(p) {
  return await p.evaluate(async () => {
    const names = (await caches.keys()).filter((x) => x.startsWith('folio-shell-'))
    if (names.length !== 1) return undefined
    const entries = (await (await caches.open(names[0])).keys()).map((r) => new URL(r.url).pathname)
    return { name: names[0], entries }
  })
}
async function cold(offline) {
  await ctx.close()
  await open(offline)
  return launch()
}
async function inspectServer() {
  // A fresh, independent client reads the server after queued writes finish.
  let cookie
  const call = async (route, body) => {
    const response = await fetch(base + '/api/v1' + route, {
      method: body ? 'POST' : 'GET',
      headers: {
        origin: base,
        'x-folio-client': '1',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw Error('Read failed (' + response.status + ')')
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return response
  }
  await call('/auth/login', { username: 'owner', password: testPass })
  const vaults = (await (await call('/vaults')).json()).vaults
  assert.equal(vaults.length, 1)
  const root = '/vaults/' + vaults[0].id + '/sync/'
  const list = (await (await call(root + 'list', {})).json()).files
  const entry = list.find((f) => f.path === 'Offline log.md')
  assert.ok(entry)
  return (await call(root + 'read', { file: entry })).text()
}

try {
  const settings = await start()
  await open()
  const initial = ctx.pages()[0]
  const check = await ctx.newCDPSession(initial)
  phase = 'first install and public cache'
  await initial.goto(base + '/app/')
  await initial.getByText('Ready offline', { exact: true }).waitFor()
  await initial.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  const cache = await shellCache(initial)
  assert.ok(
    cache?.entries.includes('/index.html') &&
      cache.entries.includes('/manifest.webmanifest') &&
      cache.entries.includes('/icon-512.png') &&
      cache.entries.length > 10,
  )
  assert.ok(cache.entries.every((p) => !/^\/(api|mcp|pair|welcome)\b/.test(p)))
  const errors = await check.send('Page.getInstallabilityErrors')
  assert.equal(errors.installabilityErrors.length, 0)
  console.log(channel, ctx.browser().version(), cache.entries.length, 'public assets')
  phase = 'installing via browser PWA protocol'
  await debuggerApi.send('PWA.install', { manifestId, installUrlOrBundleUrl: base + '/app/' })
  installed = true
  await debuggerApi.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' })
  if (desktopEdge) await initial.goto('about:blank')
  let p = await launch()
  await initial.close()
  phase = 'owner setup and initial sync'
  await button(p, 'Self-hosted server').click()
  await button(dialog(p), 'Connect').click()
  await dialog(p).getByLabel('Setup key').fill(settings.setup)
  await dialog(p).getByLabel('Username').fill('owner')
  await dialog(p).getByLabel('Password').fill(testPass)
  await button(dialog(p), 'Create administrator').click()
  await dialog(p).getByLabel('New vault name').fill('Field journal')
  await button(dialog(p), 'Create vault').click()
  await button(p, 'Sync activity').click()
  await expect(p.locator('main')).toContainText('0 pending operations')
  await expect(p.locator('main')).not.toContainText('not yet completed', { timeout: 15000 })
  console.log('PASS · browser installation, standalone window, setup and online sync')
  phase = 'offline cold start'
  await ctx.setOffline(true)
  await stop()
  p = await cold(true)
  await expect(button(p.locator('.treeActions'), 'New note')).toBeVisible({ timeout: 15000 })
  assert.equal(await p.evaluate(() => navigator.onLine), false)
  phase = 'writing while offline'
  await note(p, 'Offline log', marker)
  await button(p, 'Sync activity').click()
  await expect(p.locator('main')).toContainText('1 pending operation')
  phase = 'cold restart with saved offline edit'
  p = await cold(true)
  await button(p.locator('.treeScroll'), 'Offline log').click()
  await expect(p.locator('main')).toContainText(marker)
  phase = 'download and independent ZIP validation, still offline'
  const saved = p.waitForEvent('download')
  await button(p.locator('footer'), 'Export vault').click()
  const download = await saved
  const zip = await readFile(await download.path())
  const report = await readZip(new Blob([zip]))
  assert.equal(report.verified, true)
  assert.equal(report.items.find((x) => x.file.path === 'Offline log.md')?.file.text, marker)
  console.log(
    'PASS · two offline browser restarts with server stopped, queued edit and byte-checked ZIP',
  )
  phase = 'offline restore to an independent local vault'
  await button(p, 'Vaults').click()
  await button(dialog(p), 'Add or import a vault').click()
  await button(p, 'Import an existing vault').click()
  await p
    .locator('input[accept=".zip"]')
    .setInputFiles({ name: 'Restored.zip', mimeType: 'application/zip', buffer: zip })
  await expect(dialog(p)).toContainText('Backup verified')
  await button(dialog(p), 'Import as new vault').click()
  await expect(p.locator('main')).toContainText(marker)
  await button(p, 'Vaults').click()
  await button(dialog(p), 'Field journal').click()
  await button(p, 'Sync activity').click()
  await expect(p.locator('main')).toContainText('1 pending operation')
  console.log('PASS · restored a new copy offline, original queue unchanged')
  phase = 'handling an older client'
  await start()
  compatibility = true
  await ctx.setOffline(false)
  await expect(p.locator('main')).toContainText('Update the app before syncing.', { timeout: 18000 })
  assert.ok(blocked > 0)
  await expect(p.locator('main')).toContainText('1 pending operation')
  phase = 'worker update notification and old-tab safety'
  const another = await ctx.newPage()
  await another.goto(base + '/app/')
  await button(another, 'Settings').click()
  await expect(another.locator('.deviceSettings')).toContainText('Ready for offline launch')
  version = 2
  await button(another, 'Check for updates').click()
  await expect(another.locator('.updateNotice')).toContainText('An update is ready.', {
    timeout: 20000,
  })
  await expect(p.locator('.updateNotice')).toContainText('An update is ready.')
  await another.close()
  assert.ok(await p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting))
  await expect(p.locator('main')).toContainText('1 pending operation')
  await button(p.locator('.treeScroll'), 'Offline log').click()
  await expect(p.locator('main')).toContainText(marker)
  console.log(
    'PASS · simulated HTTP 428 retained the pending note, second worker waits for both windows to close',
  )
  phase = 'new worker activation after all app windows close'
  compatibility = false
  // Close every client and the browser process. No skipWaiting or forced reload.
  p = await cold(false)
  console.log(
    'Activation check',
    await p.evaluate(async () => ({
      caches: await caches.keys(),
      waiting: !!(await navigator.serviceWorker.getRegistration())?.waiting,
    })),
  )
  await expect
    .poll(async () => (await shellCache(p))?.name?.startsWith('folio-shell-next-'), { timeout: 15000 })
    .toBe(true)
  await button(p, 'Sync activity').click()
  await expect(p.locator('main')).toContainText('1 pending operation')
  phase = 'retry after safe update'
  await button(p, 'Resume').click()
  await expect(p.locator('main')).toContainText('0 pending operations', { timeout: 20000 })
  assert.equal(await inspectServer(), marker)
  console.log(
    'PASS · new worker active, original bytes synced after resume and read independently from restarted server',
  )
  phase = 'offline cold start after update'
  await stop()
  p = await cold(true)
  await button(p.locator('.treeScroll'), 'Offline log').click()
  await expect(p.locator('main')).toContainText(marker)
  await button(p, 'Settings').click()
  await expect(p.locator('.deviceSettings')).toContainText('Installed app')
  await expect(p.locator('.deviceSettings')).toContainText('Ready for offline launch')
  assert.ok((await shellCache(p))?.name?.startsWith('folio-shell-next-'))
  console.log('PASS · offline reopening and persistence status after update')
} catch (e) {
  console.error('PWA check failed during ' + phase + ' (' + e.name + ').')
  const line = e.stack
    ?.split('\n')
    .find((l) => l.includes('check-pwa.mjs:'))
    ?.match(/check-pwa\.mjs:\d+:\d+/)?.[0]
  if (line) console.error(line)
  if (!phase.includes('owner') && !phase.includes('installing via'))
    console.error(e.message.replace(/[a-z0-9_-]{30,}/gi, '[omitted]').slice(0, 400))
  process.exitCode = 1
} finally {
  if (installed && debuggerApi)
    await debuggerApi.send('PWA.uninstall', { manifestId }).catch(() => {
      console.error('Unable to uninstall from the disposable profile')
      process.exitCode = 1
    })
  await ctx?.close()
  await stop()
  await rm(folder, { recursive: true, force: true, maxRetries: 4 })
}
