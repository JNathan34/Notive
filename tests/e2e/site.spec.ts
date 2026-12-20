import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { button, fits } from './steps.ts'
import type Axe from 'axe-core'

const routes = [
  '',
  'download/',
  'help/',
  'self-host/',
  'storage/',
  'privacy/',
  'terms/',
  'support/',
].map((p) => '/welcome/' + p)
test('the public guide and gallery have working local routes, screenshots and a portable sample', async ({
  page,
  request,
  baseURL,
}) => {
  const failures: string[] = []
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 || new URL(r.url()).origin !== baseURL)
      failures.push(r.status() + ' ' + r.url())
  })
  const targets = new Set<string>(),
    ids = new Set<string>()
  const path = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
  await page.route('**/__notive-checks__/axe.js', (route) =>
    route.fulfill({ path, contentType: 'text/javascript' }),
  )
  test.setTimeout(120000)
  for (const route of routes) {
    const response = await page.goto(route)
    expect(response?.ok()).toBe(true)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    expect(await page.locator('main').innerText()).not.toMatch(/Folio|Lorem ipsum|Testimonial/i)
    expect(await page.title()).toContain('Notive')
    const unavailable = page.locator('a:not([href])')
    await expect(unavailable).toHaveCount(1)
    await expect(unavailable).toHaveAttribute('data-accounts', 'https://notive.plexpoint.uk')
    await expect(unavailable).toBeHidden()
    for (const link of await page
      .locator('a[href]')
      .evaluateAll((items) => items.map((a) => (a as HTMLAnchorElement).href))) {
      const url = new URL(link)
      if (url.origin === baseURL) targets.add(url.pathname + url.hash)
      else expect(url.origin + url.pathname).toMatch(/^https:\/\/github\.com\/JNathan34\/Notive(\/|$)/)
    }
    for (const id of await page.locator('[id]').evaluateAll((items) => items.map((a) => a.id)))
      ids.add(route + '#' + id)
    await page.evaluate(async () => {
      await document.fonts.ready
      for (const image of document.images) {
        if (image.src) {
          image.loading = 'eager'
          await image.decode()
        }
      }
    })
    await page.addScriptTag({ url: '/__notive-checks__/axe.js' })
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: theme === 'light' ? 1320 : 390, height: 842 })
      if (theme === 'dark') await button(page, 'Use dark theme').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await page.evaluate(async () => {
        await Promise.all(document.getAnimations().map((a) => a.finished))
      })
      const report = await page.evaluate(async () => {
        const { axe } = window as typeof window & { axe: typeof Axe }
        return (
          await axe.run(document, {
            runOnly: {
              type: 'tag',
              values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
            },
          })
        ).violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))
      })
      expect.soft(report, route + ' ' + theme).toEqual([])
      await fits(page)
    }
    await button(page, 'Use light theme').click()
    for (const width of [320, 360, 768, 1024]) {
      await page.setViewportSize({ width, height: 800 })
      await fits(page)
    }
  }
  const allowed = [...routes, '/app/', '/welcome/media/Field-atlas.zip', ...ids]
  for (const target of targets) expect(allowed).toContain(target)
  for (const route of routes) expect(targets.has(route)).toBe(true)
  for (const name of ['panorama', 'valley']) {
    const url = '/welcome/media/' + name + '.svg'
    const drawing = await request.get(url)
    expect(drawing.ok()).toBe(true)
    expect(drawing.headers()['content-type']).toContain('image/svg+xml')
    const bytes = await drawing.body()
    expect(bytes.length).toBeLessThan(600_000)
    const source = bytes.toString('utf8')
    expect(source.match(/<polygon /g)?.length).toBeGreaterThan(1000)
    expect(source).not.toMatch(/NaN|Infinity|\d+\.\d{3,}/)
    expect(
      await page.evaluate(async (path) => {
        const img = new Image()
        img.src = path
        await img.decode()
        return img.naturalWidth > 0 && img.naturalHeight > 0
      }, url),
    ).toBe(true)
  }
  const sample = await request.get('/welcome/media/Field-atlas.zip')
  expect(sample.headers()['content-type']).toContain('application/zip')
  expect(sample.headers()['content-disposition']).toContain('Field-atlas.zip')
  expect((await sample.body()).equals(await readFile('docs/screenshots/Field-atlas.zip'))).toBe(true)
  expect(failures).toEqual([])
})
test('choose and zoom each view, persist theme, navigate on a phone, open the application', async ({
  page,
}) => {
  await page.goto('/welcome/')
  for (const name of ['Reader', 'Editor', 'Graph', 'Canvas', 'Dark mode']) {
    const choice = button(page.locator('#tour'), name)
    await choice.click()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
    const src = await choice.getAttribute('data-shot')
    const opener = button(page, 'Enlarge current screenshot')
    await expect(opener.locator('img')).toHaveAttribute('src', src!)
    await opener.click()
    const modal = page.getByRole('dialog')
    await expect(modal).toBeVisible()
    await expect(modal.locator('img')).toHaveAttribute('src', src!)
    const shot = await modal.locator('img').evaluate(async (img: HTMLImageElement) => {
      await img.decode()
      // Sample the rendered screenshot itself, independent of the site's own theme.
      const canvas = document.createElement('canvas')
      canvas.width = 32
      canvas.height = 20
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      let light = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 3 * 180) light++
      }
      return { width: img.naturalWidth, light: light / (pixels.length / 4) }
    })
    expect(shot.width).toBeGreaterThanOrEqual(1416)
    if (name === 'Dark mode') expect(shot.light).toBeLessThan(0.25)
    else expect(shot.light, name + ' should show the light theme').toBeGreaterThan(0.75)
    await page.keyboard.press('Escape')
    await expect(modal).toBeHidden()
    await expect(opener).toBeFocused()
  }
  await page.setViewportSize({ width: 360, height: 820 })
  await button(page, 'Use dark theme').click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await button(page, 'Open navigation').click()
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await expect(navigation.getByRole('link').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Open navigation')).toBeFocused()
  await button(page, 'Open navigation').click()
  await navigation.getByRole('link', { name: 'Download' }).click()
  await expect(page).toHaveURL(/\/welcome\/download\/$/)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('link', { name: 'Open web app', exact: true }).click()
  await expect(button(page, 'Create a local vault')).toBeVisible()
  await expect(page).toHaveURL(/\/app\/$/)
})
