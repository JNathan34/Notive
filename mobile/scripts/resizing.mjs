// Runs in an offline browser with the Android bridge contract. Resizing exercises
// viewport handling in the editor, not a physical keyboard or an Android IME.
import { expect } from '@playwright/test'

export async function checkResizing({ page, button, bars }) {
  const root = page.locator('html')
  const content = page.locator('.cm-content')
  const text = 'Coast 北 · café 🌊'
  const fit = async (width, height) => {
    await page.setViewportSize({ width, height })
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const frame = document.querySelector('.desk').getBoundingClientRect()
            const visible = window.visualViewport
            return {
              overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
              width: Math.round(frame.width),
              height: Math.round(frame.height),
              visibleHeight: Math.round(visible.height),
              viewport: Math.round(
                parseFloat(document.documentElement.style.getPropertyValue('--viewport')),
              ),
            }
          }),
        { message: 'Workspace should fit ' + width + ' × ' + height },
      )
      .toEqual({ overflow: 0, width, height, visibleHeight: height, viewport: height })
  }
  const appearance = async () => {
    await expect(root).toHaveAttribute('data-font', 'readable')
    await expect(root).toHaveAttribute('data-theme', 'dark')
    await expect(root).toHaveAttribute('data-contrast', 'true')
    await expect(root).toHaveAttribute('data-reduce', 'true')
    await expect.poll(bars).toBe('DARK')
  }
  await fit(320, 640)
  await button('Dark').tap()
  await page.getByLabel('Editor typeface').selectOption('readable')
  const size = page.getByRole('slider', { name: /Font size/ })
  await size.press('End')
  await expect(size).toHaveValue('26')
  await page.getByRole('checkbox', { name: 'High contrast' }).check()
  await page.getByRole('checkbox', { name: 'Reduce motion' }).check()
  await appearance()
  await page.locator('.mobileNav').getByRole('button', { name: 'New note' }).tap()
  const dialog = page.getByRole('dialog', { name: 'New note' })
  await dialog.locator('input[data-focus]').fill('Field notes')
  await dialog.getByRole('button', { name: 'Create note' }).tap()
  await expect(content).toHaveCSS('font-size', '26px')
  await content
    .locator('.cm-line')
    .first()
    .tap({ position: { x: 8, y: 10 } })
  await expect(content).toBeFocused()
  await expect(page.locator('.mobileNav')).toBeHidden()
  await fit(360, 330)
  await expect(content).toBeFocused()
  await page.keyboard.insertText(text)
  await expect(content).toContainText(text)
  await expect(page.locator('.cm-scroller')).toBeInViewport()
  await expect(page.locator('[data-native-pending=true]')).toHaveCount(0)
  const done = button('Done typing')
  await expect(done).toBeInViewport({ ratio: 1 })
  await button('Attach files').scrollIntoViewIfNeeded()
  await expect(done).toBeInViewport({ ratio: 1 })
  await fit(740, 360)
  await page.evaluate(() => window.dispatchEvent(new Event('notive-resume')))
  await expect(content).toContainText(text)
  await expect(button('Read')).toBeHidden()
  await done.tap()
  await expect(content).not.toBeFocused()
  await expect(page.locator('.mobileNav')).toBeVisible()
  await button('Read').tap()
  const reading = page.locator('.prose')
  for (const [width, height] of [
    [320, 640],
    [834, 1194],
    [1194, 834],
    [360, 760],
  ]) {
    await fit(width, height)
    await expect(reading).toContainText(text)
    await expect(reading).toHaveCSS('font-size', '26px')
    await expect(reading).toBeInViewport()
  }
  await page.reload()
  await expect(reading).toContainText(text)
  await expect(reading).toHaveCSS('font-size', '26px')
  await appearance()
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  console.log(
    'Scaled editor kept 26px text, readable typeface, dark theme, contrast and motion preferences offline.',
  )
  console.log(
    'Phone layout kept the Unicode edit through viewport reduction, landscape, tablet, resume and reload.',
  )
}
