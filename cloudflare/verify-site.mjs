// Read-only verification of public assets on an explicitly approved target. An isolated browser
// profile holds a synthetic local note. Never submits data or credentials.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium, expect } from '@playwright/test'
import { button, dialog, note } from '../tests/e2e/steps.ts'
import { readZip } from '../packages/storage/archive.ts'
const edition = process.argv.includes('--site-only') ? 'site-only' : 'accounts'
const directory = join(import.meta.dirname, '.wrangler', edition)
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
  await initial.close()
  await button(p, 'Dropbox').click()
  await expect(dialog(p).getByRole('status')).toContainText('not available')
  await button(dialog(p), 'Got it').click()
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
