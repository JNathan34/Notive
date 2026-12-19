// Validate the assembled local review folder without starting a server or visiting the public site.
import assert from 'node:assert/strict'
import { readFile, realpath, stat } from 'node:fs/promises'
import { join, relative, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { chromium, webkit } from '@playwright/test'

if (!process.argv[2]) throw Error('Pass a private review folder.')
const root = await realpath(process.argv[2])
const pageUrl = pathToFileURL(join(root, 'START-HERE.html')).href
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const issues = []
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ colorScheme, offline: true })
      page.on('request', (req) => {
        if (!/^(file|data):/.test(req.url())) issues.push('External request')
      })
      page.on('pageerror', (err) => issues.push(err.message.slice(0, 160)))
      page.on('console', (msg) => {
        if (msg.type() === 'error') issues.push(msg.text().slice(0, 120))
      })
      await page.goto(pageUrl)
      await page.evaluate(() => document.fonts.ready)
      assert(
        await page.evaluate(
          () =>
            document.fonts.check('16px Inter') &&
            document.fonts.check('32px Newsreader') &&
            [...document.fonts].length >= 2 &&
            [...document.fonts].every((f) => f.status === 'loaded'),
        ),
      )
      assert(
        await page.evaluate(
          () =>
            [...document.images].length === 2 &&
            [...document.images].every((i) => i.complete && i.naturalWidth > 0),
        ),
      )
      assert.equal(await page.locator('a.download[download]').count(), 6)
      assert.equal(await page.locator('a[download][href="Evidence/Field-atlas.zip"]').count(), 1)
      const links = await page
        .locator('a')
        .evaluateAll((items) => items.map((a) => [a.href, a.hasAttribute('download')]))
      assert.equal(links.filter(([, d]) => d).length, 7)
      for (const [url, download] of links) {
        if (!url.startsWith('file:')) {
          assert(
            !download &&
              ['https://notive.plexpoint.uk', 'https://github.com'].includes(new URL(url).origin),
          )
          continue
        }
        const target = await realpath(fileURLToPath(url))
        const rel = relative(root, target)
        assert(!isAbsolute(rel) && !rel.startsWith('..') && (await stat(target)).isFile())
      }
      const registration = page.locator('a[href="Guide/setup.html"]')
      assert(await registration.isVisible())
      await registration.click()
      await page.waitForURL(pathToFileURL(join(root, 'Guide/setup.html')).href)
      assert.equal(await page.locator('main pre code').count(), 3)
      await page.locator('a[href="../START-HERE.html"]').first().click()
      await page.waitForURL(pageUrl)
      const handbook = page.locator('a[href="Guide/index.html"]')
      assert.equal(await handbook.count(), 2)
      assert(await handbook.first().isVisible())
      await handbook.first().focus()
      await page.keyboard.press('Enter')
      await page.waitForURL(pathToFileURL(join(root, 'Guide/index.html')).href)
      assert.equal(await page.locator('main h1').count(), 1)
      await page.locator('a[href="../START-HERE.html"]').first().click()
      await page.waitForURL(pageUrl)
      const summary = page.locator('summary')
      await summary.focus()
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('details[open] code').count(), 6)
      assert(
        (await page.locator('details[open] code').allTextContents()).every((d) =>
          /^[0-9a-f]{64}$/.test(d),
        ),
      )
      const checker = page.locator('#file-check')
      const picker = checker.getByLabel('Choose a file to check')
      const status = checker.getByRole('status')
      assert(await picker.isVisible(), 'SHA-256 is available in the local page')
      await page.keyboard.press('Tab')
      assert(await picker.evaluate((el) => document.activeElement === el))
      const apk = await page.locator('a.download[href$=".apk"]').getAttribute('href')
      const original = join(root, apk)
      const name = apk.split('/').at(-1)
      const file = { name, mimeType: 'application/octet-stream' }
      async function verdict(input, expected, message) {
        await picker.setInputFiles(input)
        await page.waitForFunction(
          (expected) => document.querySelector('#file-check [role=status]').dataset.state === expected,
          expected,
        )
        assert.match(await status.innerText(), message)
        assert(await picker.isEnabled())
        assert.equal(await picker.inputValue(), '')
      }
      await verdict(original, 'match', /Android APK matches/)
      assert(await picker.evaluate((el) => document.activeElement === el))
      await page.evaluate(() => {
        Object.defineProperty(File.prototype, 'arrayBuffer', {
          configurable: true,
          value: async () => {
            throw new DOMException('Simulated read failure', 'NotReadableError')
          },
        })
      })
      await verdict(original, 'error', /Could not read/)
      await page.evaluate(() => {
        delete File.prototype.arrayBuffer
      })
      const damaged = await readFile(original)
      damaged[Math.floor(damaged.length / 2)] ^= 1
      await verdict({ ...file, buffer: damaged }, 'mismatch', /Android APK does not match/)
      await verdict(
        { ...file, buffer: damaged.subarray(0, 32) },
        'mismatch',
        /Stop and get a fresh copy/,
      )
      await verdict(
        { ...file, name: 'another.apk', buffer: Buffer.from('unrelated') },
        'unknown',
        /original file name/,
      )
      await verdict(original, 'match', /Android APK matches/)
      if (engine === chromium && colorScheme === 'light') {
        const image = await page.locator('a.download[href*="/amd64/"]').getAttribute('href')
        await verdict(join(root, image), 'match', /Linux x64 matches/)
      }
      await picker.dispatchEvent('cancel')
      assert.match(await status.innerText(), /No file selected/)
      await summary.focus()
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 880 })
        assert(await handbook.last().isVisible())
        assert(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              [...document.querySelectorAll('article,.download,dd,#file-check,[role=status]')].every(
                (el) => el.scrollWidth <= el.clientWidth + 1,
              ),
          ),
          engine.name() + ' overflow at ' + width,
        )
      }
      await page.keyboard.press('Space')
      assert.equal(await page.locator('details[open]').count(), 0)
      if (process.argv[3] && engine === chromium) {
        const width = colorScheme === 'light' ? 1440 : 390
        await page.setViewportSize({ width, height: 880 })
        await page.evaluate(() => scrollTo(0, 0))
        await page.screenshot({
          path: join(process.argv[3], 'Review-' + width + '.png'),
          fullPage: true,
        })
      }
      await page.close()
      // Use a separate page for axe injection. The layout and request checks above run with the shipped CSP.
      const audit = await browser.newPage({ colorScheme, offline: true, bypassCSP: true })
      await audit.goto(pageUrl)
      await audit.addScriptTag({ content: axe })
      await audit.locator('summary').click()
      await audit.locator('#file-check input').setInputFiles(original)
      await audit.locator('[data-state=match]').waitFor()
      for (const width of [390, 1440]) {
        await audit.setViewportSize({ width, height: 900 })
        const failures = await audit.evaluate(async () =>
          (
            await window.axe.run(document, {
              runOnly: {
                type: 'tag',
                values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
              },
            })
          ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
        )
        if (failures.length) issues.push({ engine: engine.name(), colorScheme, width, failures })
      }
      await audit.close()
      const basic = await browser.newPage({ javaScriptEnabled: false, offline: true, colorScheme })
      await basic.goto(pageUrl)
      await basic.locator('summary').click()
      assert(await basic.locator('#file-check').isHidden())
      assert.equal(await basic.locator('details[open] code').count(), 6)
      assert.equal(await basic.locator('a.download:visible').count(), 6)
      await basic.close()
      console.log(
        engine.name(),
        colorScheme,
        'checked SHA-256, changed bytes, truncation, wrong names, retry, links, images, fonts, keyboard, widths and axe.',
      )
    }
  } finally {
    await browser.close()
  }
}
assert.deepEqual(issues, [])
