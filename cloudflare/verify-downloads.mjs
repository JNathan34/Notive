// Read-only smoke check for the explicitly staged public test builds.
// Confirm actual browser downloads, not only HEAD responses or rendered links.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { publicFeed } from '../scripts/update-feed.mjs'
import { checkBytes, releasePath, updateFile } from '../packages/security/updates.ts'

export async function verifyDownloads(page) {
  const origin = new URL(page.url()).origin
  await page.getByRole('link', { name: 'Download Notive', exact: true }).click()
  await expect(page).toHaveURL(origin + '/welcome/download/')
  const main = page.getByRole('main')
  await expect(main.getByText(/Public test builds/)).toBeVisible()
  const records = (await publicFeed()).flatMap((item) => (item.release ? [item.release] : []))
  await expect(main.locator('a[download]')).toHaveCount(records.length + 1)
  await expect(main.locator('a[href*="github.com"]')).toHaveCount(0)
  await expect(main.getByText(/EXE · Unsigned/)).toHaveCount(2)
  await expect(main.getByText(/APK · Test signing key/)).toBeVisible()
  async function download(file, path) {
    const link = main.locator('a[download="' + file + '"]')
    await expect(link).toHaveAttribute('href', path)
    const [result] = await Promise.all([page.waitForEvent('download'), link.click()])
    assert.equal(result.url(), origin + path)
    assert.equal(result.suggestedFilename(), file)
    assert.equal(await result.failure(), null)
    try {
      return await readFile(await result.path())
    } finally {
      await result.delete()
    }
  }
  let sums = ''
  for (const r of records) {
    const file = updateFile(r)
    const received = await download(file, new URL(releasePath(r)).pathname)
    await checkBytes(r, received)
    sums += r.sha256 + '  ' + file + '\n'
  }
  await main.locator('.hashes summary').click()
  for (const r of records) await expect(main.getByText(r.sha256, { exact: true })).toBeVisible()
  const checksums = await download('SHA256SUMS.txt', '/updates/v1/SHA256SUMS.txt')
  assert.equal(checksums.toString('utf8'), sums)
  await expect(page).toHaveURL(origin + '/welcome/download/')
  console.log(
    'PASS  Website buttons downloaded both Windows installers, the Android APK and matching checksums.',
  )
}
