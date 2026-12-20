// Run Chromium against a loopback proxy to the exact minified Worker and
// staged website. Public DNS and other users' browser profiles are never used.
import { chromium, expect } from '@playwright/test'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { runtime, origin } from './runtime.mjs'
import { loopback } from './loopback.mjs'
import { verifyDownloads } from './verify-downloads.mjs'

const dir = await mkdtemp(join(tmpdir(), 'notive-browse-'))
const userData = join(dir, 'profile')
let server, mf, ctx
const visited = []
try {
  const assetsOnly = process.argv.includes('--site-only')
  const accountsOnly = process.argv.includes('--accounts')
  mf = await runtime(
    false,
    accountsOnly ? {} : { ACCESS_MODE: 'public', TOKEN_KEY: randomBytes(32).toString('base64') },
    undefined,
    { assetsOnly, accountsOnly },
  )
  const downloads =
    !assetsOnly &&
    !accountsOnly &&
    (await access(new URL('.wrangler/release/updates/v1/SHA256SUMS.txt', import.meta.url)).then(
      () => true,
      (e) => {
        if (e.code !== 'ENOENT') throw e
        return false
      },
    ))
  const local = await loopback(dir, async (url, init) => {
    if (init.method !== 'GET') throw Error('Unexpected request')
    visited.push(url.split('?')[0])
    const response = await mf.dispatchFetch(origin + url, init)
    if (!response.ok) console.error('Unexpected static response', response.status, url.split('?')[0])
    return response
  })
  server = local.server
  const args = local.args
  const open = async (offline = false) => {
    ctx = await chromium.launchPersistentContext(userData, {
      args,
      headless: true,
      offline,
      acceptDownloads: downloads,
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
  if (accountsOnly) {
    await expect(p.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
      'href',
      '/app/#account',
    )
    for (const width of [320, 375, 760, 920, 980, 1024, 1090, 1180, 1366]) {
      await p.setViewportSize({ width, height: 860 })
      const header = await p.locator('header.siteHead').evaluate((node) => {
        const boxes = Array.from(node.querySelectorAll('a, button'))
          .filter((b) => b.getClientRects().length)
          .map((b) => b.getBoundingClientRect())
        return {
          fits:
            node.scrollWidth <= innerWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1,
          overlaps: boxes.some((b, i) =>
            boxes
              .slice(i + 1)
              .some(
                (t) =>
                  Math.min(t.right, b.right) - Math.max(t.left, b.left) > 1 &&
                  Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top) > 1,
              ),
          ),
        }
      })
      assert.deepEqual(header, { fits: true, overlaps: false }, 'Website navigation at ' + width)
    }
  }
  assert(!visited.some((url) => url.startsWith('/updates/')))
  if (downloads) {
    await verifyDownloads(p)
    await p.goto(origin + '/')
  }
  const openApp = p.getByRole('banner').getByRole('link', { name: 'Open app', exact: true })
  await expect(openApp).toHaveAttribute('href', '/app/')
  await openApp.click()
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
      !list.includes('/availability.json') &&
      !list.some((k) => /^\/(?:welcome|api|pair|updates)\/|^\/$/.test(k)),
  )
  const providers = { google: 'Google Drive', onedrive: 'OneDrive', dropbox: 'Dropbox' }
  const dialog = p.getByRole('dialog')
  const status = dialog.getByRole('status')
  const badge = (kind) => p.locator('#storage-status-' + kind)
  const refresh = async () => {
    const response = p.waitForResponse((r) => new URL(r.url()).pathname === '/availability.json')
    await button(dialog, 'Check again').click()
    await response
  }
  for (const [kind, provider] of Object.entries(providers)) {
    await expect(badge(kind)).toHaveText('Sign-in off')
    await expect(button(p, provider)).toHaveAccessibleDescription('Sign-in off')
    await button(p, provider).click()
    await expect(status).toContainText(provider + ' sign-in is not available yet')
    await expect(dialog.getByRole('link', { name: 'How storage works' })).toHaveAttribute(
      'href',
      '/welcome/storage/#providers',
    )
    await refresh()
    await expect(status).toContainText('sign-in is not available yet')
    await expect(button(dialog, 'Continue to ' + provider)).toHaveCount(0)
    for (const width of [320, 390, 740, 1366]) {
      await p.setViewportSize({ width, height: width === 740 ? 360 : 750 })
      assert(
        await dialog.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
        ),
      )
    }
    await button(dialog, 'Got it').click()
  }
  if (accountsOnly) {
    await ctx.setOffline(true)
    await button(p, 'Dropbox').click()
    await expect(status).toContainText('Couldn’t check Dropbox')
    await expect(badge('dropbox')).toHaveText('Check status')
    await ctx.setOffline(false)
    await refresh()
    await expect(status).toContainText('Dropbox sign-in is not available yet')
    await button(dialog, 'Got it').click()
  } else if (!assetsOnly) {
    // Exercise each provider independently with a local Worker and no OAuth request.
    // A fresh check must enable only the registered service, even in an open dialog.
    for (const [kind, provider] of Object.entries(providers)) {
      await button(p, provider).click()
      await expect(status).toContainText('sign-in is not available yet')
      await mf.dispose()
      mf = await runtime(
        false,
        {
          TOKEN_KEY: randomBytes(32).toString('base64'),
          [kind.toUpperCase() + '_CLIENT_ID']: 'local-check',
          [kind.toUpperCase() + '_CLIENT_SECRET']: randomBytes(32).toString('hex'),
        },
        undefined,
        { broker: true },
      )
      await refresh()
      await expect(button(dialog, 'Continue to ' + provider)).toBeEnabled()
      await expect(dialog).toContainText('adds a way to sign in')
      for (const other of Object.keys(providers)) {
        await expect(badge(other)).toHaveText(other === kind ? 'Connect' : 'Sign-in off')
      }
      await button(dialog, 'Cancel').click()
      await button(p, 'Notive account').click()
      await expect(button(dialog, 'Sign in with a passkey')).toBeVisible()
      await expect(button(dialog, 'Sign in with ' + provider)).toBeEnabled()
      await expect(
        dialog.getByRole('group', { name: 'Sign in with storage' }).getByRole('button'),
      ).toHaveCount(1)
      await button(dialog, 'Sign in with ' + provider).click()
      await expect(button(dialog, 'Continue to ' + provider)).toBeEnabled()
      await expect(dialog).toContainText('adds a way to sign in')
      if (kind === 'onedrive') await expect(dialog).toContainText('administrator approval')
      await button(dialog, 'Cancel').click()
      // Mirror the broker's safe failure redirect. Review must not send a second OAuth request.
      await p.goto(origin + '/app/?connection_error=' + kind)
      await expect(dialog).toHaveAccessibleName(provider + ' sign-in didn’t finish')
      assert.equal(p.url(), origin + '/app/')
      if (kind === 'onedrive') await expect(dialog).toContainText('Need admin approval')
      await button(dialog, 'Review sign-in').click()
      await expect(button(dialog, 'Continue to ' + provider)).toBeEnabled()
      await button(dialog, 'Cancel').click()
    }
    assert(
      visited
        .filter((path) => path.startsWith('/api/'))
        .every((path) => ['/api/v1/setup', '/api/v1/auth/profile'].includes(path)),
    )
    console.log(
      'PASS  Provider status, consent entry and sign-in failure guidance with three local Worker configurations.',
    )
  }
  await button(p, 'Self-hosted server').click()
  assert.equal(
    visited.some((path) => path.startsWith('/api/')),
    !assetsOnly && !accountsOnly,
  )
  await expect(p.getByLabel('Server address')).toHaveValue('')
  await button(p.getByRole('dialog'), 'Cancel').click()
  await button(p, 'Create a local vault').click()
  await p.getByLabel('Vault name').fill('Cloudflare test vault')
  await p.getByLabel('Ask this browser to keep local data').uncheck()
  await button(p.getByRole('dialog'), 'Create vault').click()
  await expect(p.locator('.prose')).toContainText('Cloudflare test vault')
  if (accountsOnly) {
    await p.goto(origin + '/app/#account')
    await expect(button(p, 'Sign in with a passkey')).toBeVisible()
    assert(visited.includes('/api/v1/auth/profile'))
    await p.keyboard.press('Escape')
    await expect(p.getByRole('dialog')).toHaveCount(0)
    await expect(p.locator('.prose')).toContainText('Cloudflare test vault')
    assert(await p.evaluate(async () => (await caches.match('/api/v1/auth/profile')) === undefined))
  }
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
    'Verified ' +
      (accountsOnly ? 'account' : assetsOnly ? 'static' : 'broker') +
      ' HTTPS preview, public homepage after install, storage availability, offline editing and two cold restarts with the local origin stopped.',
  )
} finally {
  await ctx?.close()
  server?.close()
  await mf?.dispose()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
