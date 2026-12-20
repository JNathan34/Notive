// Read-only verification of public assets on an explicitly approved target. An isolated browser
// profile holds a synthetic local note. Never submits data or credentials.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium, expect } from '@playwright/test'
import { button, dialog, note } from '../tests/e2e/steps.ts'
import { readZip } from '../packages/storage/archive.ts'
import { verifyDownloads } from './verify-downloads.mjs'
const siteOnly = process.argv.includes('--site-only')
const broker = process.argv.includes('--broker')
assert.ok(!(siteOnly && broker), 'Choose one service edition.')
const edition = siteOnly ? 'site-only' : broker ? 'notive' : 'accounts'
const directory = join(import.meta.dirname, '.wrangler', broker ? 'release' : edition)
const providers = { google: 'Google Drive', onedrive: 'OneDrive', dropbox: 'Dropbox' }
const required =
  process.argv
    .find((arg) => arg.startsWith('--providers='))
    ?.slice('--providers='.length)
    .split(',')
    .filter(Boolean) ?? []
assert.ok(
  required.every((kind) => broker && Object.hasOwn(providers, kind)),
  'Verify named broker providers only.',
)
const origin = new URL(
  'https://' +
    JSON.parse(await readFile(join(import.meta.dirname, '.wrangler', edition + '.json'), 'utf8'))
      .routes[0].pattern,
).origin
const manifestId = origin + '/'
const channel = process.argv[2] ?? 'chromium'
if (!['chromium', 'chrome'].includes(channel)) throw Error('Choose Chromium or Chrome.')
const profile = await mkdtemp(join(tmpdir(), 'notive-https-'))
let ctx,
  protocol,
  installed = false
async function start(offline = false) {
  ctx = await chromium.launchPersistentContext(profile, {
    channel,
    headless: true,
    viewport: null,
    acceptDownloads: true,
    args: ['--window-size=1370,910', '--disable-background-networking', '--no-default-browser-check'],
  })
  ctx.setDefaultTimeout(20000)
  if (offline) await ctx.setOffline(true)
  protocol = await ctx.browser().newBrowserCDPSession()
}
async function launch() {
  const arrival = ctx.waitForEvent('page')
  const [{ targetId }, p] = await Promise.all([protocol.send('PWA.launch', { manifestId }), arrival])
  await p.waitForURL(origin + '/app/')
  await p.waitForFunction(() => matchMedia('(display-mode: standalone)').matches)
  const { windowId } = await protocol.send('Browser.getWindowForTarget', { targetId })
  await protocol.send('Browser.setWindowBounds', { windowId, bounds: { width: 1320, height: 865 } })
  await expect.poll(() => p.evaluate(() => innerWidth)).toBeGreaterThan(990)
  return p
}
async function cold() {
  await ctx.close()
  await start(true)
  const p = await launch()
  assert.equal(await p.evaluate(() => navigator.onLine), false)
  return p
}
try {
  if (process.argv.includes('--all-assets')) {
    const paths = (await readdir(directory, { recursive: true, withFileTypes: true })).filter(
      (d) => d.isFile() && d.name !== '_headers',
    )
    for (const d of paths) {
      const local = join(d.parentPath, d.name)
      const route = local
        .slice(directory.length)
        .replaceAll('\\', '/')
        .replace(/index\.html$/, '')
      const response = await fetch(origin + route, {
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      })
      assert.equal(response.status, 200, route)
      assert.ok(
        Buffer.from(await response.arrayBuffer()).equals(await readFile(local)),
        route + ' content differed',
      )
      assert.ok(
        response.headers.get('content-security-policy')?.includes("frame-ancestors 'none'"),
        route + ' missing CSP',
      )
    }
    console.log(paths.length + ' HTTPS assets and routes verified byte for byte.')
  }
  await start()
  const initial = ctx.pages()[0]
  await initial.goto(origin + '/app/')
  await initial.getByText('Ready offline', { exact: true }).waitFor()
  const pageSession = await ctx.newCDPSession(initial)
  assert.equal((await pageSession.send('Page.getInstallabilityErrors')).installabilityErrors.length, 0)
  await protocol.send('PWA.install', { manifestId, installUrlOrBundleUrl: origin + '/app/' })
  installed = true
  await protocol.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' })
  const p = await launch()
  await initial.goto(origin + '/')
  await expect(initial.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(initial.locator('a[href="/app/"]').first()).toBeVisible()
  if (process.argv.includes('--downloads')) {
    assert.ok(broker, 'Check downloads on the public service only.')
    await verifyDownloads(initial)
  }
  await initial.close()
  const availability = await fetch(origin + '/availability.json', {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  assert.equal(availability.status, 200)
  assert.deepEqual(
    await availability.json(),
    siteOnly ? { storage: 'local' } : { storage: broker ? 'broker' : 'local', accounts: 'passkey' },
  )
  if (broker) {
    const res = await fetch(origin + '/api/v1/setup', {
      headers: { 'X-Folio-Client': '1' },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    assert.equal(res.status, 200)
    const status = await res.json()
    assert.ok(status.hosted && status.cloudOnly && !status.needsSetup && !status.user)
    assert.equal(status.maxFileBytes, 16 * 1024 * 1024)
    assert.deepEqual(
      [...status.available].sort(),
      [...required].sort(),
      'Public provider configuration differs from the approved list.',
    )
    await button(p, 'Notive account').click()
    await expect(button(dialog(p), 'Sign in with a passkey')).toBeVisible()
    await expect(button(dialog(p), 'Create an account')).toBeVisible()
    // Stop at the first-party disclosure. Live consent uses separate approved test accounts.
    for (const [kind, name] of Object.entries(providers)) {
      const option = button(dialog(p), 'Sign in with ' + name)
      if (!required.includes(kind)) {
        await expect(option).toHaveCount(0)
        continue
      }
      await option.click()
      await expect(button(dialog(p), 'Continue to ' + name)).toBeEnabled()
      await expect(dialog(p)).toContainText('adds a way to sign in')
      await button(dialog(p), 'Cancel').click()
      await button(p, 'Notive account').click()
      await expect(button(dialog(p), 'Sign in with a passkey')).toBeVisible()
    }
    await p.keyboard.press('Escape')
    await expect(p.getByRole('dialog')).toHaveCount(0)
  }
  for (const [kind, name] of Object.entries(providers)) {
    const enabled = required.includes(kind)
    await expect(button(p, name)).toHaveAccessibleDescription(enabled ? 'Connect' : 'Sign-in off')
    await button(p, name).click()
    if (enabled) {
      await expect(button(dialog(p), 'Continue to ' + name)).toBeEnabled()
      await expect(dialog(p)).toContainText('stores encrypted provider tokens')
      if (kind === 'onedrive') await expect(dialog(p)).toContainText('administrator approval')
      await button(dialog(p), 'Cancel').click()
    } else {
      await expect(dialog(p).getByRole('status')).toContainText('not available')
      await button(dialog(p), 'Got it').click()
    }
    console.log(
      name + ' connection screen checked. ' + (enabled ? 'Consent available.' : 'Sign-in off.'),
    )
  }
  await button(p, 'Create a local vault').click()
  await p.getByLabel('Vault name').fill('Seaside notebook')
  await p.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(p), 'Create vault').click()
  await expect(p.locator('.prose')).toContainText('Seaside notebook')
  const marker = 'Offline — tide tables 旅'
  await note(await cold(), 'High tide', marker)
  const final = await cold()
  await button(final.locator('.treeScroll'), 'High tide').click()
  await expect(final.locator('main')).toContainText(marker)
  const saved = final.waitForEvent('download')
  await button(final.locator('footer'), 'Export vault').click()
  const file = await saved
  const zip = await readZip(new Blob([await readFile(await file.path())]))
  assert.ok(zip.items.some((i) => i.file.path === 'High tide.md' && i.file.text === marker))
  console.log(
    ctx.browser().version() +
      ' installed the hosted PWA. Standalone launch, two offline restarts, saved note and ZIP bytes passed.',
  )
} finally {
  if (installed && protocol)
    await protocol.send('PWA.uninstall', { manifestId }).catch(() => {
      process.exitCode = 1
    })
  await ctx?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
