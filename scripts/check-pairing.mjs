// Real TLS, browser, service, CORS, SQLite and app UI. Only the Android bridge is a fixture.
// Use a temporary, untrusted certificate in two ephemeral browser contexts. No OS trust changes.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { request } from 'node:http'
import { createServer as tls } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { createServer } from '../apps/server/app.ts'
import { config } from '../apps/server/config.ts'

const folder = await realpath(await mkdtemp(join(tmpdir(), 'notive-pair-')))
const gitOpenSSL = 'C:/Program Files/Git/usr/bin/openssl.exe'
const command = existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl'
const native = 'https://notive.localhost'
const pass = randomUUID() + randomUUID()
let app, proxy, browser
let stage = 'preparing disposable TLS'
try {
  const cert = join(folder, 'server.pem'),
    key = join(folder, 'server.key')
  const certRun = spawnSync(
    command,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  if (certRun.status !== 0) throw Error('Install OpenSSL on this test machine.')
  let dest
  proxy = tls({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    if (!dest || !req.url.startsWith('/')) return res.writeHead(503).end()
    const passThrough = request(
      { host: '127.0.0.1', port: dest, method: req.method, path: req.url, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode, r.headers)
        r.pipe(res)
      },
    )
    passThrough.on('error', () => res.destroy())
    req.pipe(passThrough)
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const origin = 'https://127.0.0.1:' + proxy.address().port
  const settings = await config({ PUBLIC_ORIGIN: origin, DATA_DIR: folder, BACKUP_INTERVAL_HOURS: '0' })
  app = await createServer(settings)
  await app.listen({ host: '127.0.0.1', port: 0 })
  dest = app.server.address().port
  const setup = await app.inject({
    method: 'POST',
    url: '/api/v1/setup',
    headers: { origin, 'x-folio-client': '1' },
    payload: { username: 'owner', password: pass, key: settings.setup },
  })
  assert.equal(setup.statusCode, 200)
  stage = 'loading native UI'
  browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP notive.localhost:443 127.0.0.1:' + proxy.address().port],
  })
  const device = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  // This fixture sends a cross-origin call to loopback. Allow it only in this disposable client.
  await device.grantPermissions(['local-network-access'], { origin: native })
  const web = await browser.newContext({ ignoreHTTPSErrors: true })
  const system = await web.newPage(),
    client = await device.newPage()
  let external = ''
  const store = new Map()
  let authCount = 0,
    violation = false,
    preflight = 0
  proxy.on('request', (req) => {
    if (req.headers.origin === native) {
      if (req.headers.cookie) violation = true
      if (req.method === 'OPTIONS') preflight++
      if (req.headers.authorization) authCount++
    }
  })
  await client.exposeFunction('deviceCommand', (method, url, value) => {
    if (method === 'open') external = url
    else {
      if (url !== origin) throw Error('Unexpected session origin')
      if (method === 'set') store.set(url, value)
      else if (method === 'get') return store.get(url) ?? null
      else throw Error('Unexpected device method')
    }
  })
  await client.addInitScript(() => {
    window.NotiveMobile = Object.freeze({
      platform: 'android',
      openExternal: (url) => window.deviceCommand('open', url),
      setSession: (url, v) => window.deviceCommand('set', url, v),
      getSession: (url) => window.deviceCommand('get', url),
    })
  })
  await client.goto(native)
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const pair = async () => {
    external = ''
    await button(client, 'Self-hosted server').click()
    await client.getByLabel('Server address').fill(origin)
    await button(client, 'Connect').click()
    stage = 'displaying the challenge code'
    await expect(client.locator('.pairCode')).toBeVisible()
    stage = 'opening the external address'
    await expect.poll(() => external.startsWith(origin + '/pair/#')).toBe(true)
    const code = (await client.locator('.pairCode').innerText()).replace(/\s/g, '')
    assert.ok(/^\d{8}$/.test(code) && !external.includes(code))
    return code
  }
  stage = 'launch and cancellation'
  await pair()
  stage = 'cancel the first challenge'
  const cancellation = client.waitForResponse(
    (r) =>
      r.url().endsWith('/device/poll') &&
      r.request().method() === 'POST' &&
      r.request().postDataJSON().cancel === true,
  )
  await button(client, 'Cancel sign-in').click()
  assert.ok((await cancellation).ok())
  await button(client, 'Cancel').click()
  await system.goto(external)
  stage = 'cancelled challenge error'
  await expect(system.getByRole('alert')).toContainText('expired or was cancelled')
  stage = 'browser authentication'
  const code = await pair()
  await system.goto(external)
  stage = 'browser login form'
  await system.getByLabel('Username').fill('owner')
  assert.ok(system.url() === origin + '/pair/')
  await system.getByLabel('Password').fill(pass)
  await button(system, 'Sign in').click()
  await system.getByLabel('8-digit code').fill(code === '12345678' ? '87654321' : '12345678')
  await button(system, 'Approve this device').click()
  await expect(system.getByRole('alert')).toContainText('does not match')
  assert.equal(store.size, 0)
  await system.reload()
  await system.getByLabel('8-digit code').fill(code)
  await button(system, 'Approve this device').click()
  await expect(system.getByText('Device approved')).toBeVisible()
  stage = 'app redemption'
  await expect(client.getByLabel('New vault name')).toBeVisible({ timeout: 12000 })
  assert.ok(store.size === 1 && /^[\w-]{43}$/.test(store.get(origin)))
  stage = 'checking browser credentials'
  assert.ok(preflight > 0 && authCount > 0 && !violation)
  assert.equal((await device.cookies()).length, 0)
  assert.equal(await system.evaluate(() => sessionStorage.getItem('folio:pairing')), null)
  assert.ok(!JSON.stringify(await device.storageState({ indexedDB: true })).includes(store.get(origin)))
  assert.ok(!JSON.stringify(await web.storageState({ indexedDB: true })).includes(store.get(origin)))
  stage = 'session reuse after web view restart'
  await client.getByLabel('New vault name').fill('Device test')
  await button(client, 'Create vault').click()
  await expect(button(client, 'More')).toBeVisible()
  await client.reload()
  await button(client, 'More').click()
  await expect(button(client, 'Sync activity')).toBeVisible()
  await button(client, 'Sync activity').click()
  await expect(client.locator('main')).toContainText('0 pending operations')
  await expect(client.locator('main')).not.toContainText('not yet completed', { timeout: 18000 })
  console.log(
    'PASS · real Chromium and HTTPS service, synthetic bridge · cancellation, cookie isolation, wrong code, approval, CORS, secure-store boundary, vault sync and reload',
  )
} catch (e) {
  // A browser failure can contain the pairing fragment, a credential field or a response body.
  console.error('Device handshake failed during ' + stage + ' (' + (e.name || 'error') + ').')
  process.exitCode = 1
} finally {
  await browser?.close()
  if (proxy?.listening) {
    proxy.closeAllConnections()
    await new Promise((resolve) => proxy.close(resolve))
  }
  if (app) await app.close()
  await rm(folder, { recursive: true, force: true })
}
