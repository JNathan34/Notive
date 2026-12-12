// Render the Play banner from the supplied wordmark and the editor's vector artwork.
// It contains no screenshot, product mock-up, user data or external resource.
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const repo = resolve(import.meta.dirname, '../..')
const store = resolve(repo, 'mobile/store')
const server = await createServer({
  root: repo,
  configFile: false,
  cacheDir: resolve(repo, 'mobile/node_modules/.vite-store'),
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
})
const art = await (async () => {
  try {
    const { Landscape } = await server.ssrLoadModule('/packages/ui/Landscape.tsx')
    return renderToStaticMarkup(createElement(Landscape))
  } finally {
    await server.close()
  }
})()
const data = async (file) => (await readFile(file)).toString('base64')
const wordmark = await data(resolve(store, 'wordmark-light.png'))
const font = await data(
  resolve(
    repo,
    'node_modules/@fontsource-variable/newsreader/files/newsreader-latin-wght-normal.woff2',
  ),
)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 })
  await page.context().setOffline(true)
  await page.setContent(`
    <!doctype html><html lang="en"><meta charset="utf-8"><title>Notive • Play feature graphic</title>
    <style>
    @font-face {font-family: Newsreader; font-weight: 200 800; src: url(data:font/woff2;base64,${font}) format('woff2')}
    * { box-sizing: border-box }
    body { margin:0; width:1024px; height:500px; overflow:hidden; color:#21144d; background:#f8f8ff }
    svg { position:absolute; width:762px; height:500px; right:0; background:linear-gradient(#d8ceff,#f9f4ff 52%); clip-path:ellipse(61% 113% at 92% 70%) }
    main { position:absolute; left:70px; top:121px }
    img { width:282px; margin-left:-7px; display:block }
    h1 { font:485 55px/1.05 Newsreader; letter-spacing:-2.2px; margin:39px 0 0 }
    span { color:#6236db }
    </style>
    <body>${art}<main><img src="data:image/png;base64,${wordmark}" alt="Notive" />
      <h1>Markdown notes,<br/><span>even offline.</span></h1>
    </main></body></html>`)
  await page.evaluate(async () => {
    await Promise.all(Array.from(document.images, (image) => image.decode()))
    await document.fonts.ready
    if (!document.fonts.check('485 55px Newsreader')) throw Error('Display font unavailable.')
  })
  const banner = await page.screenshot({ type: 'png', omitBackground: false })
  if (banner[25] !== 2 || banner.readUInt32BE(16) !== 1024 || banner.readUInt32BE(20) !== 500)
    throw Error('Unexpected banner format.')
  await writeFile(resolve(store, 'play-feature-1024x500.png'), banner)
} finally {
  await browser.close()
}
