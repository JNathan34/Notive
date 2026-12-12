import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { button, createVault, fits } from './steps.ts'
import type Axe from 'axe-core'

test.use({ serviceWorkers: 'block' })
test('automated accessibility checks on the primary workspace surfaces', async ({ page }, info) => {
  test.setTimeout(180000)
  const path = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
  await createVault(page, 'Fieldnotes')
  await page.route('**/__folio-tests__/axe.js', (route) =>
    route.fulfill({ path, contentType: 'text/javascript' }),
  )
  await page.addScriptTag({ url: '/__folio-tests__/axe.js' })
  const inspect = async (label: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )
    })
    const report = await page.evaluate(async () => {
      const { axe } = window as typeof window & { axe: typeof Axe }
      const result = await axe.run(document, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
        },
      })
      return {
        violations: result.violations.map((x) => ({
          id: x.id,
          target: x.nodes.map((n) => n.target),
          fix: x.help,
        })),
        review: result.incomplete.map((x) => ({ id: x.id, target: x.nodes.map((n) => n.target) })),
      }
    })
    if (report.review.length)
      await info.attach(label + ' manual checks', {
        contentType: 'application/json',
        body: JSON.stringify(report.review, null, 2),
      })
    expect(report.violations, label).toEqual([])
    await fits(page)
  }
  for (const theme of ['Light', 'Dark']) {
    await button(page.locator('.rail'), 'Settings').click()
    await button(page, theme).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase())
    for (const name of [
      'Home',
      'Files',
      'Read',
      'Edit',
      'Graph',
      'Search',
      'Tasks',
      'Calendar',
      'Canvas',
      'AI Connections',
      'Settings',
      'Sync activity',
    ]) {
      await button(name === 'Read' || name === 'Edit' ? page : page.locator('.rail'), name).click()
      if (name === 'Read') await expect(page.locator('.prose')).toBeVisible()
      if (name === 'Edit') await expect(page.locator('.cm-content')).toBeVisible()
      if (name === 'Graph') await expect(page.locator('.legend')).toContainText('1 node')
      if (name === 'Canvas' || name === 'AI Connections')
        await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
      await inspect(theme + ' ' + name)
      if (name === 'Edit') {
        await page.setViewportSize({ width: 740, height: 360 })
        await page.getByRole('textbox', { name: 'Markdown editor' }).focus()
        await expect(button(page, 'Done typing')).toBeVisible()
        await inspect(theme + ' compact editor')
        await button(page, 'Done typing').click()
        await expect(page.getByRole('group', { name: 'Scroll note' })).toBeFocused()
        await page.setViewportSize({ width: 1440, height: 920 })
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page.locator('.mobileNav'), 'Files').click()
  await expect(page.locator('dialog.drawer')).toBeVisible()
  await inspect('Phone drawer')
  await button(page, 'Close files').click()
})

test('keyboard readers can scroll the note independently of the editing caret', async ({ page }) => {
  await createVault(page, 'Keyboard reading')
  await button(page, 'Edit').click()
  const editor = page.getByRole('textbox', { name: 'Markdown editor' })
  const text = Array.from({ length: 100 }, (_, i) => 'Observation ' + i).join('\n')
  await editor.focus()
  await page.keyboard.insertText(text)
  await page.keyboard.press('Control+Home')
  const scroll = page.getByRole('group', { name: 'Scroll note' })
  await scroll.focus()
  await expect(scroll).toBeFocused()
  await page.keyboard.press('Home')
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(0)
  await page.keyboard.press('PageDown')
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(400)
  await page.keyboard.press('Tab')
  await expect(editor).toBeFocused()
})
