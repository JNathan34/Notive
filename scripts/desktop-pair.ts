// The installed Tauri process, the server and Windows Credential Manager are
// real. Only URL dispatch is redirected, to a new temporary Edge profile, so
// this test never opens the operator's normal browser or changes trust stores.
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer as https } from 'node:https'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium, expect, type Page } from '@playwright/test'
import { createServer } from '../apps/server/app.ts'
import { config } from '../apps/server/config.ts'
import type { Invoke } from '../packages/providers/native.ts'
import { button, dialog } from '../tests/e2e/steps.ts'

type Launch = (work: (page: Page) => Promise<void>, tls: string) => Promise<void>
type Host = typeof window & { __TAURI__: { core: { invoke: Invoke } }; testAddress?: string }

async function certificate(root: string) {
  const keyPath = join(root, 'test.key')
  const crtPath = join(root, 'test.pem')
  const openssl = join(process.env.ProgramFiles!, 'Git', 'usr', 'bin', 'openssl.exe')
  await promisify(execFile)(
    openssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-noenc',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      keyPath,
      '-out',
      crtPath,
    ],
    { windowsHide: true },
  )
  const cert = await readFile(crtPath)
  const publicKey = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
  const fingerprint = createHash('sha256').update(publicKey).digest('base64')
  return {
    options: { key: await readFile(keyPath), cert },
    tls: '--ignore-certificate-errors-spki-list=' + fingerprint,
  }
}

async function present(page: Page, origin: string) {
  return page.evaluate(async (origin) => {
    const { invoke } = (window as Host).__TAURI__.core
    const token = await invoke<string | null>('get_session', { origin })
    if (!token) return false
    if (JSON.stringify([localStorage, sessionStorage]).includes(token))
      throw Error('A native token was copied into Web Storage.')
    return /^[a-zA-Z0-9_-]{43}$/.test(token)
  }, origin)
}

export async function checkPairing(root: string, launch: Launch) {
  const { options, tls } = await certificate(root)
  const proxy = https(options)
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const address = proxy.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'https://127.0.0.1:' + address.port
  const password = randomBytes(24).toString('base64url')
  let shutdown: (() => Promise<void>) | undefined
  try {
    const settings = await config({
      PUBLIC_ORIGIN: origin,
      DATA_DIR: join(root, 'server'),
      BACKUP_INTERVAL_HOURS: '0',
    })
    const backend = await createServer(settings)
    shutdown = () => backend.close()
    const created = await backend.inject({
      method: 'POST',
      url: '/api/v1/setup',
      headers: { origin, 'x-folio-client': '1' },
      payload: { username: 'review', password, key: settings.setup },
    })
    assert.equal(created.statusCode, 200, 'Could not initialise the disposable server.')
    const native = new Set<string>()
    let badRequest = false
    proxy.on('request', (request, response) => {
      const route = request.url ?? ''
      const headers = request.headers
      if (headers.origin === 'https://tauri.localhost' && request.method !== 'OPTIONS') {
        const device = route.startsWith('/api/v1/auth/device/')
        if (
          headers.cookie ||
          headers['x-folio-client'] !== '1' ||
          (device && headers.authorization) ||
          (!device &&
            route !== '/api/v1/setup' &&
            !/^Bearer [a-zA-Z0-9_-]{43}$/.test(headers.authorization ?? ''))
        )
          badRequest = true
        native.add(route)
      }
      backend.routing(request, response)
    })
    let ownsSession = false
    try {
      await launch(async (page) => {
        await expect(button(page, 'Self-hosted server')).toBeVisible({ timeout: 15000 })
        assert.equal(await present(page, origin), false, 'A session already exists for this origin.')
        if (
          process.env.GITHUB_ACTIONS === 'true' &&
          process.env.RUNNER_ENVIRONMENT === 'github-hosted'
        ) {
          // Exercise the real shell only in a disposable VM. This value is
          // never a valid login ticket and the actual pair flow stays isolated.
          await page.evaluate(
            (url) => (window as Host).__TAURI__.core.invoke('open_pairing', { url }),
            origin + '/pair/#' + 'x'.repeat(43),
          )
          assert.equal(page.url(), 'https://tauri.localhost/')
          console.log('The hosted Windows shell accepted the disposable browser URL')
        }
        ownsSession = true
        const intercepted = await page.evaluate(() => {
          const host = (window as Host).__TAURI__
          const invoke = host.core.invoke
          const instrumented: Invoke = async <T>(
            name: string,
            body?: Record<string, unknown> | Uint8Array,
            options?: { headers: Record<string, string> },
          ) => {
            if (name === 'open_pairing') {
              if (!body || !('url' in body) || typeof body.url !== 'string')
                throw Error('Invalid pairing request.')
              ;(window as Host).testAddress = body.url
              return undefined as T
            }
            return invoke<T>(name, body, options)
          }
          host.core = { ...host.core, invoke: instrumented }
          return host.core.invoke === instrumented
        })
        assert.ok(intercepted, 'Could not isolate browser dispatch.')
        await button(page, 'Self-hosted server').click()
        await page.getByLabel('Server address').fill(origin)
        await button(dialog(page), 'Connect').click()
        const output = page.getByLabel('Sign-in code')
        await expect(output).toBeVisible({ timeout: 15000 })
        const link = await page.evaluate(() => (window as Host).testAddress)
        assert.ok(link)
        assert.ok(
          link.startsWith(origin + '/pair/#') &&
            /^[a-zA-Z0-9_-]{43}$/.test(link.slice((origin + '/pair/#').length)),
        )
        const code = (await output.innerText()).replace(/\s/g, '')
        assert.ok(/^\d{8}$/.test(code))
        const browser = await chromium.launch({
          channel: 'msedge',
          headless: true,
          args: [tls, '--disable-background-networking', '--proxy-server=http://127.0.0.1:1'],
        })
        try {
          const tab = await browser.newPage({ serviceWorkers: 'block' })
          tab.setDefaultTimeout(15000)
          await tab.goto(link).catch(() => {
            throw Error('Could not reach the isolated sign-in page.')
          })
          await tab.getByLabel('Username').fill('review')
          assert.ok(
            tab.url() === origin + '/pair/',
            'The browser ticket was not removed from the address bar.',
          )
          await tab
            .getByLabel('Password')
            .fill(password)
            .catch(() => {
              throw Error('Could not fill the sign-in form.')
            })
          await button(tab, 'Sign in').click()
          const confirmation = tab.getByLabel('8-digit code')
          await confirmation.waitFor({ state: 'visible' })
          assert.equal(await present(page, origin), false, 'Signing in must not approve a device.')
          await confirmation.fill(code === '00000000' ? '11111111' : '00000000')
          await button(tab, 'Approve this device').click()
          await expect(tab.getByText(/code does not match/)).toBeVisible()
          assert.equal(await present(page, origin), false, 'Incorrect approval code was accepted.')
          await confirmation.fill(code).catch(() => {
            throw Error('Missing device code field.')
          })
          await button(tab, 'Approve this device').click()
          await expect(tab.getByRole('heading', { name: 'Device approved' })).toBeVisible()
        } finally {
          await browser.close()
        }
        await page.getByLabel('New vault name').fill('Dockside')
        assert.equal(await present(page, origin), true)
        await button(dialog(page), 'Create vault').click()
        await expect(button(page, 'Sync activity')).toBeVisible({ timeout: 15000 })
      }, tls)
      await launch(async (page) => {
        assert.equal(await present(page, origin), true)
        await button(page, 'Sync activity').click()
        await button(page, 'Sign out on this device').click()
        await button(dialog(page), 'Sign out').click()
        await expect.poll(() => present(page, origin)).toBe(false)
        ownsSession = false
      }, tls)
      for (const endpoint of [
        'setup',
        'auth/device/start',
        'auth/device/poll',
        'vaults',
        'auth/logout',
      ])
        assert.ok(native.has('/api/v1/' + endpoint), 'Missing expected native request for ' + endpoint)
      assert.equal(badRequest, false, 'Unexpected native authentication headers.')
      console.log(
        'PASS  Loopback HTTPS, isolated Edge handoff, approval, polling, credential restart and sign-out',
      )
    } finally {
      if (ownsSession)
        await launch(async (page) => {
          await page.evaluate(
            (origin) => (window as Host).__TAURI__.core.invoke('set_session', { origin, token: null }),
            origin,
          )
        }, tls)
    }
  } finally {
    proxy.closeAllConnections()
    proxy.close()
    await shutdown?.()
  }
}
