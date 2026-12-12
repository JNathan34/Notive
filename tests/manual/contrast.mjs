// Manually selected controls for which axe could not infer a background.
// Sample three pixels behind the hidden text on each real rendered surface.
// This covers these specific states only. Run after a production build.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium, webkit, expect } from '@playwright/test'
import { button, createVault } from '../e2e/steps.ts'
import assert from 'node:assert/strict'
const port = process.env.FOLIO_PREVIEW_PORT || '14271'
const server = spawn(process.execPath, ['scripts/serve.mjs'], {
  env: { ...process.env, FOLIO_PREVIEW_PORT: port },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
})
let current
try {
  const started = await Promise.race([
    once(server.stdout, 'data').then(() => true),
    once(server, 'exit').then(() => false),
  ])
  assert(started, 'Cannot start the private loopback preview. Check FOLIO_PREVIEW_PORT.')
  for (const engine of [chromium, webkit]) {
    current = await engine.launch()
    for (const mode of ['light', 'dark']) {
      const page = await current.newPage({
        baseURL: 'http://127.0.0.1:' + port,
        colorScheme: mode,
        serviceWorkers: 'block',
        viewport: { width: 1400, height: 920 },
      })
      await createVault(page, 'Fieldnotes')
      await button(page.locator('.rail'), 'Settings').click()
      await button(page, mode === 'dark' ? 'Dark' : 'Light').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode)
      const measure = async (kind, selectors) => {
        await page.evaluate(async () => {
          await document.fonts.ready
          await Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations === 1)
              .map((a) => a.finished.catch(() => {})),
          )
        })
        const png = await page.screenshot({
          animations: 'disabled',
          style:
            '*::placeholder,body *{-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important;}',
        })
        const measures = await page.evaluate(
          async ({ selector, pixels }) => {
            const img = await createImageBitmap(
              new Blob([Uint8Array.from(atob(pixels), (s) => s.charCodeAt(0))], { type: 'image/png' }),
            )
            const canvas = document.createElement('canvas')
            canvas.width = img.width
            canvas.height = img.height
            const ctx = canvas.getContext('2d', { willReadFrequently: true })
            ctx.drawImage(img, 0, 0)
            const colorCtx = document
              .createElement('canvas')
              .getContext('2d', { willReadFrequently: true })
            const lum = (rgb) =>
              rgb
                .slice(0, 3)
                .map((c) => c / 255)
                .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
                .reduce((s, v, i) => s + [0.2126, 0.7152, 0.0722][i] * v, 0)
            return [...document.querySelectorAll(selector)]
              .filter(
                (e) =>
                  e.getClientRects().length &&
                  getComputedStyle(e).visibility === 'visible' &&
                  e.getBoundingClientRect().width > 0,
              )
              .map((e) => {
                const style = getComputedStyle(e, e.matches('input') ? '::placeholder' : null)
                const box = e.getBoundingClientRect()
                const y = Math.round(box.top + box.height / 2)
                let op = e.matches('input') ? +style.opacity : 1
                for (let n = e; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity)
                colorCtx.clearRect(0, 0, 1, 1)
                colorCtx.fillStyle = style.color
                colorCtx.fillRect(0, 0, 1, 1)
                const fg = [...colorCtx.getImageData(0, 0, 1, 1).data]
                op *= fg[3] / 255
                const rs = [0.3, 0.5, 0.7].map((f) => {
                  const bg = [...ctx.getImageData(Math.round(box.left + box.width * f), y, 1, 1).data]
                  const L = lum(fg.map((c, i) => c * op + bg[i] * (1 - op))),
                    B = lum(bg)
                  return (Math.max(L, B) + 0.05) / (Math.min(L, B) + 0.05)
                })
                return {
                  label: e.tagName + (e.classList[0] ? '.' + e.classList[0] : ''),
                  ratio: Math.min(...rs),
                }
              })
          },
          { selector: selectors, pixels: png.toString('base64') },
        )
        console.log(
          engine.name(),
          mode,
          kind,
          measures.map((x) => x.label + ' ' + x.ratio.toFixed(2)).join(' | '),
        )
        assert.equal(measures.length, kind === 'drawer' ? 6 : 1)
        for (const { label, ratio } of measures) assert.ok(ratio >= 4.5, label + ' did not reach 4.5:1')
      }
      await button(page.locator('.rail'), 'Graph').click()
      await expect(page.locator('.legend')).toContainText('1 node')
      await measure('graph', 'input[placeholder]')
      await page.setViewportSize({ width: 390, height: 844 })
      await button(page.locator('.mobileNav'), 'Files').click()
      await expect(page.locator('dialog.drawer')).toBeVisible()
      await measure(
        'drawer',
        'dialog.drawer :is(button[aria-label="Fieldnotes · Switch vault"] > .trim,.treeSearch,kbd,.sectionHeading,button[title="Getting started.md"] > .trim,.treeBottom > span)',
      )
      await page.close()
    }
    await current.close()
    current = null
  }
} finally {
  server.kill()
  await current?.close()
}
