// A closed network context exercises each rendered handbook chapter, including file links and the compact navigation.
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve, basename } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { chromium, webkit } from '@playwright/test'
if (!process.argv[2]) throw Error('Choose the generated manual directory.')
const guide = resolve(process.argv[2])
const chapters = (await readdir(guide)).filter((n) => n.endsWith('.html'))
const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
assert(chapters.length >= 15)
assert(chapters.includes('updates.html'))
assert(chapters.includes('setup.html'))
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const failures = []
  const links = []
  const anchors = new Set()
  const errors = []
  try {
    const page = await browser.newPage({ offline: true })
    const audit = await browser.newPage({ offline: true, bypassCSP: true })
    for (const p of [page, audit]) {
      p.on('pageerror', (err) => errors.push(err.name))
      p.on('request', (request) => {
        if (!/^(?:file|data):/.test(request.url())) errors.push('External request')
      })
    }
    for (const name of chapters) {
      const url = pathToFileURL(join(guide, name)).href
      await page.goto(url)
      assert.equal(await page.locator('main h1').count(), 1)
      const ids = await page.locator('[id]').evaluateAll((nodes) => nodes.map((n) => n.id))
      assert.equal(ids.length, new Set(ids).size, name)
      ids.forEach((id) => anchors.add(name + '#' + id))
      const hrefs = await page.locator('a').evaluateAll((items) => items.map((a) => a.href))
      for (const href of hrefs) {
        if (/^https?:/.test(href)) continue
        const dest = new URL(href)
        assert.equal(dest.protocol, 'file:')
        const target = fileURLToPath(dest)
        if (target.startsWith(guide + '\\') || target.startsWith(guide + '/')) {
          assert(chapters.includes(basename(target)), target)
          if (dest.hash) links.push(basename(target) + decodeURIComponent(dest.hash))
        } else {
          assert(
            [
              resolve(guide, '../START-HERE.html'),
              resolve(guide, '../Evidence/Field-atlas.zip'),
            ].includes(target),
          )
          assert((await stat(target)).isFile())
        }
      }
      for (const [width, mode] of [
        [320, 'dark'],
        [390, 'light'],
        [768, 'dark'],
        [1024, 'light'],
        [1440, 'light'],
      ]) {
        await page.emulateMedia({ colorScheme: mode })
        await page.setViewportSize({ width, height: 900 })
        // A colour scheme change replaces the source of the wordmark. Wait for
        // selection before decoding to avoid racing a cancelled image request.
        await page.waitForFunction(
          (dark) => {
            const logo = document.querySelector('.brand img')
            const current = dark ? document.querySelector('.brand source').srcset : logo.src
            return (
              logo.currentSrc === current &&
              [...document.images].every((i) => i.complete && i.naturalWidth > 0)
            )
          },
          mode === 'dark',
          { timeout: 8000 },
        )
        await page.evaluate(async () => {
          for (const d of document.querySelectorAll('details')) d.open = window.innerWidth <= 770
          await document.fonts.ready
          await Promise.all([...document.images].map((i) => i.decode()))
        })
        const ok = await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.fonts].every((f) => f.status === 'loaded'),
        )
        if (!ok) failures.push({ name, width, problem: 'layout or fonts' })
      }
      if (process.argv[3] && engine === chromium && name === 'index.html') {
        await page.screenshot({ path: join(process.argv[3], 'Handbook-wide.png') })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.screenshot({ path: join(process.argv[3], 'Handbook-phone.png') })
      }
      await audit.setViewportSize({ width: 1440, height: 960 })
      await audit.goto(url)
      await audit.addScriptTag({ content: axe })
      const issues = await audit.evaluate(async () =>
        (
          await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
          })
        ).violations.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => n.target)]),
      )
      if (issues.length) failures.push({ name, issues })
    }
    for (const link of links) assert(anchors.has(link), link)
    await page.setViewportSize({ width: 360, height: 720 })
    await page.goto(pathToFileURL(join(guide, 'index.html')).href)
    await page.locator('.compact summary').focus()
    await page.keyboard.press('Enter')
    await page.locator('.compact a[href="server.html"]').click()
    await page.locator('.topics summary').click()
    await page.locator('.topics a[href="#zimaos"]').click()
    assert(page.url().endsWith('server.html#zimaos'))
    assert.deepEqual(errors, [])
    if (failures.length) console.log(JSON.stringify(failures).slice(0, 780))
    assert.equal(failures.length, 0)
    console.log(
      engine.name(),
      chapters.length,
      'chapters at five widths,',
      links.length,
      'fragment links, compact navigation and axe passed offline.',
    )
  } finally {
    await browser.close()
  }
}
