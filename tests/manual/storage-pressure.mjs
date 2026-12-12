// Exercise a real quota refusal in an isolated Chromium profile. The override
// applies to one temporary loopback origin and never fills the physical disk.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import { chromium, expect as assertions } from '@playwright/test'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { button, createVault, editor, note } from '../e2e/steps.ts'

const expect = assertions.configure({ timeout: 15000 })
const channel = process.argv[2]
if (channel && channel !== 'chrome') throw Error('The optional channel is chrome.')
const name = 'Field log'
const first = 'Original survey · 湖'
const tideName = 'Tides'
const tideStart = 'Flat water'
const tideFinish = tideStart + ' · rising 波'
const changed = first + '\n\nNorth shore · Δ · 🦆\n'
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address()
probe.close()
await once(probe, 'close')
const origin = 'http://127.0.0.1:' + port
const preview = spawn(process.execPath, ['scripts/serve.mjs'], {
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, FOLIO_PREVIEW_PORT: String(port) },
})
const stopped = once(preview, 'exit')
async function checkExport(page, expected) {
  const opened = page.waitForEvent('download')
  await button(page, 'Export vault').click()
  const download = await opened
  const zip = new ZipReader(new Uint8ArrayReader(await readFile(await download.path())))
  try {
    const files = await zip.getEntries()
    for (const [title, content] of expected) {
      const matches = files.filter(
        (x) => x.filename === title + '.md' || x.filename.endsWith('/' + title + '.md'),
      )
      assert.equal(matches.length, 1, 'Expected a single ' + title + ' note')
      const bytes = await matches[0].getData(new Uint8ArrayWriter(), { checkSignature: true })
      assert.deepEqual(Buffer.from(bytes), Buffer.from(content))
    }
  } finally {
    await zip.close()
  }
}
async function checkCopy(page, area, filename, value) {
  const opened = page.waitForEvent('download')
  await button(area, 'Save a copy').tap()
  const copy = await opened
  assert.equal(copy.suggestedFilename(), filename)
  assert.deepEqual(await readFile(await copy.path()), Buffer.from(value))
}
async function checkA11y(element) {
  const issues = await element.evaluate(async (node) => {
    const report = await window.axe.run(node, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      },
    })
    return report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])
  })
  assert.deepEqual(issues, [])
}
async function checkRecoveryControls(page, notice) {
  for (const [width, height] of [
    [320, 560],
    [360, 230],
    [740, 320],
    [1400, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(() => page.evaluate(() => document.querySelector('.desk').clientHeight))
      .toBe(height)
    await expect(notice).toBeInViewport({ ratio: 1 })
    const controls = notice.getByRole('button')
    await expect(controls).toHaveCount(2)
    const layout = await notice.evaluate((alert) => {
      const message = alert.querySelector('span').getBoundingClientRect()
      const [left, right] = Array.from(alert.querySelectorAll('button'), (b) =>
        b.getBoundingClientRect(),
      )
      return {
        readable: message.right <= left.left + 1 || message.bottom <= left.top + 1,
        separate: left.right <= right.left,
        tappable: Math.min(left.height, right.height) >= 44,
        fits:
          alert.scrollWidth <= alert.clientWidth && document.documentElement.scrollWidth <= innerWidth,
      }
    })
    assert.deepEqual(layout, { readable: true, separate: true, tappable: true, fits: true })
  }
}
async function exercise() {
  await using profile = await mkdtempDisposable(join(tmpdir(), 'notive-quota-'))
  let ctx, page, dev
  const errors = []
  async function launch(offline = false) {
    ctx = await chromium.launchPersistentContext(profile.path, {
      baseURL: origin,
      viewport: { width: 1400, height: 900 },
      channel,
      offline,
      colorScheme: channel ? 'dark' : 'light',
      hasTouch: true,
    })
    ctx.on('weberror', (event) => errors.push(event.error().name))
    page = ctx.pages()[0] ?? (await ctx.newPage())
    page.setDefaultTimeout(25000)
    dev = await ctx.newCDPSession(page)
    if (offline)
      await page.addInitScript({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
  }
  await launch()
  console.log((channel ?? 'chromium') + ' ' + ctx.browser().version())
  try {
    await createVault(page, 'Survey')
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    await note(page, tideName, tideStart)
    await note(page, name, first)
    await checkExport(page, [
      [name, first],
      [tideName, tideStart],
    ])
    await button(page.locator('.rail'), 'Settings').click()
    const access = page.getByRole('region', { name: 'Offline access' })
    await expect(access).toContainText(/Ready for offline launch/)
    await expect(access).toContainText(/can reclaim local storage|Persistent storage granted/)
    if (await button(access, 'Request persistent storage').isVisible()) {
      await button(access, 'Request persistent storage').click()
      await expect(access).toContainText(/Persistent storage granted|did not grant persistent storage/)
    }
    const allowed = await page.evaluate(() => navigator.storage.persisted())
    await expect(access).toContainText(allowed ? 'Persistent storage granted' : 'Keep separate backups')
    await button(page.locator('.rail'), 'Files').click()
    await expect(editor(page)).toContainText(first)
    console.log('Storage request matched the browser response. Independent initial export matched.')
    assert.equal(new URL(page.url()).origin, origin)
    // Close the entire browser to release IndexedDB's existing space allowance.
    // With the server gone both subsequent browser processes must boot from cache.
    await ctx.close()
    preview.kill()
    await stopped
    await launch(true)
    const override = (quotaSize) => dev.send('Storage.overrideQuotaForOrigin', { origin, quotaSize })
    await override(1)
    const limits = await dev.send('Storage.getUsageAndQuota', { origin })
    assert(limits.overrideActive && limits.quota === 1 && limits.usage > limits.quota)
    await page.goto(origin)
    await dev.send('Network.overrideNetworkState', {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
    await expect(editor(page)).toContainText(first)
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
    await editor(page).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(changed.slice(first.length))
    const notice = page.getByRole('alert').filter({ hasText: 'Storage is full.' })
    await expect(notice).toContainText('Save a copy before closing. Free space and retry.')
    await expect(editor(page)).toContainText('North shore')
    await expect(page.locator('.desk')).toHaveAttribute('data-native-pending', 'true')
    await checkRecoveryControls(page, notice)
    await page.setViewportSize({ width: 320, height: 560 })
    await checkA11y(notice)
    await checkCopy(page, notice, name + '.md', changed)
    await page.setViewportSize({ width: 1400, height: 900 })
    await expect(notice).toBeVisible()
    console.log('Offline quota refusal kept the draft visible. Save a copy matched every UTF-8 byte.')

    // A different note is active. The first failure must remain identifiable.
    const tabs = page.locator('.tabs')
    await button(tabs, tideName).click()
    await expect(editor(page)).toContainText(tideStart)
    await button(notice, 'Review file').click()
    const one = page.getByRole('dialog', { name: 'Unsaved file', exact: true })
    await expect(one.getByRole('group', { name: name + '.md' })).toBeVisible()
    await expect(one.getByRole('group', { name: tideName + '.md' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(button(notice, 'Review file')).toBeFocused()
    await editor(page).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(tideFinish.slice(tideStart.length))
    await expect(editor(page)).toContainText('rising')
    const choose = button(notice, 'Save copies (2)')
    await expect(choose).toBeVisible()
    await checkRecoveryControls(page, notice)
    await page.setViewportSize({ width: 320, height: 560 })
    await choose.tap()
    const both = page.getByRole('dialog', { name: 'Unsaved files' })
    await expect(both).toBeVisible()
    await expect(both.getByRole('group')).toHaveCount(2)
    await checkA11y(both)
    assert(await both.evaluate((d) => d.scrollWidth <= d.clientWidth))
    for (const [title, text] of [
      [tideName, tideFinish],
      [name, changed],
    ]) {
      const filename = title + '.md'
      const entry = both.getByRole('group', { name: filename, exact: true })
      await expect(entry).toContainText(filename)
      await checkCopy(page, entry, filename, text)
    }
    await button(both, 'Close').click()
    await expect(choose).toBeFocused()
    await button(notice, 'Retry all').click()
    await expect(choose).toBeVisible()
    await expect(page.locator('.desk')).toHaveAttribute('data-native-pending', 'true')
    await page.setViewportSize({ width: 1400, height: 900 })
    console.log(
      'Two unsaved files remained available by name. Both separate copies matched their drafts.',
    )
    const cancel = page.waitForEvent('dialog').then(async (dialog) => {
      const kind = dialog.type()
      await dialog.dismiss()
      assert.equal(kind, 'beforeunload')
    })
    await Promise.all([cancel, page.close({ runBeforeUnload: true })])
    await expect(notice).toBeVisible()
    await override()
    assert.equal((await dev.send('Storage.getUsageAndQuota', { origin })).overrideActive, false)
    await button(notice, 'Retry all').click()
    await expect(notice).toHaveCount(0)
    await expect(page.locator('[data-native-pending=true]')).toHaveCount(0)
    await ctx.close()
    await launch(true)
    await page.goto(origin)
    await expect(editor(page)).toContainText('rising')
    await button(page.locator('.tabs'), name).click()
    await expect(editor(page)).toContainText('North shore')
    await checkExport(page, [
      [name, changed],
      [tideName, tideFinish],
    ])
    assert.deepEqual(errors, [])
    console.log(
      'The close warning protected both drafts. Retry all, cold offline restart and ZIP bytes passed.',
    )
  } finally {
    if (!page.isClosed()) await dev.send('Storage.overrideQuotaForOrigin', { origin }).catch(() => {})
    await ctx.close()
  }
}
try {
  assert(
    await Promise.race([once(preview.stdout, 'data').then(() => true), stopped.then(() => false)]),
    'Isolated preview failed',
  )
  await exercise()
} finally {
  if (!preview.killed && preview.exitCode === null) preview.kill()
  await stopped
}
