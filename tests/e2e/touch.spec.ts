import { expect, test } from '@playwright/test'
import { button, createVault, editor, fits, note } from './steps.ts'

test('touch editing, graph controls, landscape navigation and file drawer', async ({ page }, info) => {
  await createVault(page, 'Travel diary')
  const phone = info.project.name === 'phone'
  await fits(page)
  await note(page, 'Arrival', 'North station')
  await expect(editor(page)).toContainText('North station')
  await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible()
  await button(page, 'Read').click()
  await expect(page.locator('.prose')).toContainText('North station')
  await button(page, 'Graph').click()
  await page.getByLabel('Highlight nodes').fill('Getting')
  await page.locator('.graphSearch button').first().click()
  await expect(page.locator('.breadcrumb')).toContainText('Getting started')
  await page.setViewportSize(phone ? { width: 844, height: 390 } : { width: 1194, height: 834 })
  await fits(page)
  await button(page, 'Edit').click()
  await editor(page).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('A second entry')
  await page.keyboard.press('Control+s')
  await expect(editor(page)).toContainText('A second entry')
  if (phone) {
    await editor(page).evaluate((el) => (el as HTMLElement).blur())
    await button(page, 'Files').click()
    await expect(page.getByRole('dialog', { name: 'File browser' })).toBeVisible()
    await page.keyboard.press('Tab')
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('dialog.drawer')))
      .toBe(true)
    await page.keyboard.press('Escape')
    await expect(button(page, 'Files')).toBeFocused()
    await button(page, 'Files').click()
    await button(page, 'Close files').click()
  }
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 834, height: 1194 })
  await expect(editor(page)).toContainText('A second entry')
  await fits(page)
})
