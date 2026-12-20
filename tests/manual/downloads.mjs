// Exercise the public catalogue offline. Positive whole-file checks run against the
// staged production directory in cloudflare/verify-downloads.mjs.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publicFeed, stageUpdates } from '../../scripts/update-feed.mjs'
import { renderWebsite } from '../../scripts/render-website.mjs'
import { releasePath, updateFile } from '../../packages/security/updates.ts'
import { chromium, devices, expect } from '@playwright/test'
import { createRequire } from 'node:module'

const records = await publicFeed()
const builds = records.flatMap((item) => (item.release ? [item.release] : []))
assert.deepEqual(
  builds.map((r) => r.target),
  ['windows-x64', 'windows-arm64', 'android-review'],
)
const dir = await mkdtemp(join(tmpdir(), 'notive-download-'))
try {
  const source = join(dir, 'installers')
  const first = builds[0]
  const folder = join(source, String(first.build))
  const file = join(folder, updateFile(first))
  const target = join(dir, 'release')
  await mkdir(folder, { recursive: true })
  await mkdir(target)
  await assert.rejects(stageUpdates(target, source), { code: 'ENOENT' })
  await writeFile(file, Buffer.alloc(first.size))
  await assert.rejects(stageUpdates(target, source), /could not be verified/)
  await writeFile(file, Buffer.alloc(first.size + 1))
  await assert.rejects(stageUpdates(target, source), /unexpected update file/)
  assert.deepEqual(await readdir(target), [])
  assert.deepEqual(await stageUpdates(target), [])
  assert.deepEqual(
    (await readdir(join(target, 'updates/v1'))).sort(),
    records.map((r) => (r.release?.target ?? r.target) + '.json').sort(),
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}

const origin = 'https://downloads.example.test'
const html = (await renderWebsite(builds)).find((p) => p.path === 'download').html
const site = new URL('../../apps/site/dist/', import.meta.url)
const fallback = await readFile(new URL('download/index.html', site), 'utf8')
assert.doesNotMatch(fallback, /\/updates\/v1\//)
const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
const browser = await chromium.launch()
try {
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      ...(phone ? devices['Pixel 7'] : devices['Desktop Chrome']),
      reducedMotion: 'reduce',
      colorScheme: phone ? 'dark' : 'light',
    })
    const unexpected = []
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin === origin) {
        if (url.pathname === '/welcome/download/')
          return route.fulfill({ contentType: 'text/html', body: html })
        if (url.pathname === '/axe.js') return route.fulfill({ path: axe })
        if (/^\/welcome\/(?:media\/)?[\w.-]+$/.test(url.pathname))
          return route.fulfill({
            path: fileURLToPath(new URL(url.pathname.slice('/welcome/'.length), site)),
          })
      }
      unexpected.push(url.pathname)
      return route.abort()
    })
    await page.goto(origin + '/welcome/download/')
    await page.evaluate(() => document.fonts.ready)
    const links = page.locator('.installer a[download]')
    await expect(links).toHaveCount(3)
    await expect(links.first()).toHaveAttribute('download', updateFile(builds[phone ? 2 : 0]))
    for (const r of builds) {
      const file = updateFile(r)
      const link = page.locator('a[download="' + file + '"]')
      await expect(link).toHaveAttribute('href', new URL(releasePath(r)).pathname)
      await expect(link).toHaveAccessibleDescription(
        r.target === 'android-review' ? /Test signing key/ : /Unsigned/,
      )
    }
    await page.locator('.hashes summary').click()
    await page.addScriptTag({ url: origin + '/axe.js' })
    const issues = await page.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
          },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    )
    assert.deepEqual(issues, [])
    for (const width of phone ? [320, 360, 390, 600] : [601, 768, 900, 901, 1024, 1440]) {
      await page.setViewportSize({ width, height: 840 })
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'Overflow at ' + width,
      )
    }
    assert.deepEqual(unexpected, [])
    await page.close()
  }
} finally {
  await browser.close()
}
console.log(
  'PASS  Incomplete and invalid packages rejected. Signed download choices fit desktop and Android, with no accessibility violations or automatic downloads.',
)
