// Run Chromium against a loopback proxy to the exact minified Worker and
// staged website. Public DNS and other users' browser profiles are never used.
import { chromium, expect } from '@playwright/test'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createServer } from 'node:https'
import { randomBytes, X509Certificate, createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { runtime, origin } from './runtime.mjs'

const dir = await mkdtemp(join(tmpdir(), 'notive-browse-'))
const host = new URL(origin).hostname
const userData = join(dir, 'profile')
const serverKey = join(dir, 'test.key'),
  cert = join(dir, 'test.pem')
const openssl = 'C:/Program Files/Git/usr/bin/openssl.exe'
let server, mf, ctx
const visited = []
try {
  const result = spawnSync(
    existsSync(openssl) ? openssl : 'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=' + host,
      '-addext',
      'subjectAltName=DNS:' + host,
      '-days',
      '1',
      '-keyout',
      serverKey,
      '-out',
      cert,
    ],
    { stdio: 'ignore', windowsHide: true },
  )
  assert.equal(result.status, 0, 'OpenSSL is needed for ephemeral loopback TLS.')
  const assetsOnly = process.argv.includes('--site-only')
  mf = await runtime(
    false,
    { ACCESS_MODE: 'public', TOKEN_KEY: randomBytes(32).toString('base64') },
    undefined,
    { assetsOnly },
  )
  server = createServer(
    { key: await readFile(serverKey), cert: await readFile(cert) },
    async (req, res) => {
      try {
        if (
          req.headers.host !== host ||
          !req.url.startsWith('/') ||
          req.url.startsWith('//') ||
          req.method !== 'GET'
        )
          return res.writeHead(400).end()
        visited.push(req.url.split('?')[0])
        const response = await mf.dispatchFetch(origin + req.url, {
          redirect: 'manual',
          headers: { 'X-Folio-Client': req.headers['x-folio-client'] ?? '' },
        })
        if (!response.ok)
          console.error('Unexpected static response', response.status, req.url.split('?')[0])
        const headers = Object.fromEntries(response.headers)
        for (const name of ['content-length', 'content-encoding', 'transfer-encoding', 'connection'])
          delete headers[name]
        res.writeHead(response.status, headers)
        res.end(Buffer.from(await response.arrayBuffer()))
      } catch {
        res.destroy()
      }
    },
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const pin = createHash('sha256')
    .update(new X509Certificate(await readFile(cert)).publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64')
  const args = [
    '--ignore-certificate-errors-spki-list=' + pin,
    '--no-proxy-server',
    '--host-resolver-rules=MAP ' + host + ' 127.0.0.1:' + server.address().port + ', MAP * ~NOTFOUND',
  ]
  const open = async (offline = false) => {
    ctx = await chromium.launchPersistentContext(userData, {
      args,
      headless: true,
      offline,
      acceptDownloads: false,
    })
    return ctx.pages()[0] ?? (await ctx.newPage())
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const p = await open()
  p.on('requestfailed', (r) => console.error(new URL(r.url()).pathname, r.failure()?.errorText))
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 210))
  })
  const home = await p.goto(origin + '/')
  assert.ok(visited.includes('/') && home.ok())
  assert.ok(home.headers()['content-security-policy'].includes("object-src 'none'"))
  await expect(p.locator('h1')).toBeVisible()
  const title = await p.title()
  await p.locator('a[href="/app/"]').first().click()
  await expect(button(p, 'Create a local vault')).toBeVisible()
  await p
    .waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 25000 })
    .catch(async (err) => {
      console.error(
        'Cache failed after ' +
          visited.length +
          ' requests. Worker requested: ' +
          visited.includes('/sw.js'),
      )
      console.error(
        await p.evaluate(async () => {
          try {
            const reg = await navigator.serviceWorker.register('/sw.js')
            return reg.active?.state || 'No active worker'
          } catch (e) {
            return e.message
          }
        }),
      )
      throw err
    })
  const list = await p.evaluate(async () => {
    const current = (await caches.keys()).find((k) => k.startsWith('folio-shell-'))
    return (await (await caches.open(current)).keys()).map((r) => new URL(r.url).pathname)
  })
  assert.ok(
    list.includes('/app/') &&
      list.includes('/notices.txt') &&
      !list.some((k) => /^\/(?:welcome|api|pair)\/|^\/$/.test(k)),
  )
  for (const provider of ['Google Drive', 'OneDrive', 'Dropbox']) {
    await button(p, provider).click()
    await expect(p.getByRole('dialog').getByRole('status')).toContainText(
      'sign-in is not available yet',
    )
    await button(p.getByRole('dialog'), 'Got it').click()
  }
  await button(p, 'Self-hosted server').click()
  assert.equal(
    visited.some((path) => path.startsWith('/api/')),
    !assetsOnly,
  )
  await expect(p.getByLabel('Server address')).toHaveValue('')
  await button(p.getByRole('dialog'), 'Cancel').click()
  await button(p, 'Create a local vault').click()
  await p.getByLabel('Vault name').fill('Cloudflare test vault')
  await p.getByLabel('Ask this browser to keep local data').uncheck()
  await button(p.getByRole('dialog'), 'Create vault').click()
  await expect(p.locator('.prose')).toContainText('Cloudflare test vault')
  await p.goto(origin + '/')
  await expect(p).toHaveTitle(title)
  await ctx.close()
  ctx = undefined
  await new Promise((resolve) => server.close(resolve))
  await mf.dispose()
  mf = undefined
  const offline = await open(true)
  await offline.goto(origin + '/app/')
  await expect(offline.locator('.prose')).toContainText('Cloudflare test vault')
  await button(offline, 'Edit').click()
  await offline.locator('.cm-content').click()
  await offline.keyboard.press('Control+End')
  await offline.keyboard.insertText(' — 旅 saved offline')
  await offline.keyboard.press('Control+s')
  await expect(offline.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
  await ctx.close()
  ctx = undefined
  const again = await open(true)
  await again.goto(origin + '/app/')
  await expect(again.locator('.cm-content,.prose').first()).toContainText('旅 saved offline')
  console.log(
    'Verified HTTPS preview, public homepage after install, storage availability, offline editing and two cold restarts with the local origin stopped.',
  )
} finally {
  await ctx?.close()
  server?.close()
  await mf?.dispose()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
