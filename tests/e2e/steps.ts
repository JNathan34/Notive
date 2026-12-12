import { expect, type Page, type Locator } from '@playwright/test'
export const button = (host: Page | Locator, name: string) =>
  host.getByRole('button', { name, exact: true })
export const dialog = (page: Page) => page.getByRole('dialog')
export const editor = (page: Page) => page.locator('.cm-content')

export async function createVault(page: Page, name = 'Reading room') {
  await page.goto('/')
  await button(page, 'Create a local vault').click()
  await page.getByLabel('Vault name').fill(name)
  await page.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(page), 'Create vault').click()
  await expect(page.locator('.prose')).toContainText(name)
}
export async function note(page: Page, title: string, text: string) {
  await button(page.locator('.treeActions,.mobileNav'), 'New note').click()
  await dialog(page).locator('input[data-focus]').fill(title)
  await button(dialog(page), 'Create note').click()
  await expect(editor(page)).toBeVisible()
  await editor(page).click()
  await page.keyboard.insertText(text)
  await page.keyboard.press('Control+s')
  await expect(page.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
}
export async function fits(page: Page) {
  const metrics = await page.evaluate(() => [
    document.body.scrollWidth,
    document.documentElement.scrollWidth,
    innerWidth,
  ])
  expect(metrics[0]).toBeLessThanOrEqual(metrics[2])
  expect(metrics[1]).toBeLessThanOrEqual(metrics[2])
}
export async function operate(page: Page, label: string) {
  await button(page, 'File options').click()
  await button(dialog(page), label).click()
}
