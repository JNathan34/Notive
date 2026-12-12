// Only the explicit public files below belong in the website build. Keep it
// separate from the signed-in app and the offline worker's asset inventory.
import { copyFile, lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const root = await realpath(resolve(import.meta.dirname, '..'))
const site = join(root, 'apps', 'site')
const dist = join(site, 'dist')
const media = join(dist, 'media')
if ((await realpath(site)) !== site) throw Error('Use a canonical site directory.')
const prior = await lstat(dist).catch((error) => {
  if (error.code !== 'ENOENT') throw error
})
if (prior) {
  if (!prior.isDirectory() || prior.isSymbolicLink() || (await realpath(dist)) !== dist)
    throw Error('Refusing a linked build directory.')
  await rm(dist, { recursive: true })
}
await mkdir(media, { recursive: true })
const vite = await createServer({
  root,
  configFile: false,
  cacheDir: join(root, 'node_modules/.vite-site'),
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
})
try {
  const { generate } = await vite.ssrLoadModule('/apps/site/pages.tsx')
  const { Landscape } = await vite.ssrLoadModule('/packages/ui/Landscape.tsx')
  const pages = generate()
  for (const { path, html } of pages) {
    if (!/^[a-z-]*$/.test(path)) throw Error('Unexpected site route.')
    const target = join(dist, path)
    await mkdir(target, { recursive: true })
    await writeFile(join(target, 'index.html'), html)
  }
  for (const wide of [false, true]) {
    // The seeded ridges contain over 70,000 coordinates. Two decimals keep the
    // artwork within 0.005 viewBox units and remove platform-dependent trig noise.
    const svg = renderToStaticMarkup(createElement(Landscape, { wide }))
      .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
      .replace(/ (?:d|points)="[^"]+"/g, (geometry) =>
        geometry.replace(/-?\d+\.\d{3,}(?:e[+-]?\d+)?/gi, (n) => String(+Number(n).toFixed(2))),
      )
    await writeFile(join(media, wide ? 'panorama.svg' : 'valley.svg'), svg + '\n')
  }
  console.log('Built ' + pages.length + ' public pages under /welcome/.')
} finally {
  await vite.close()
}

for (const name of ['site.js', 'site.css']) await copyFile(join(site, name), join(dist, name))
for (const file of ['mark-light.png', 'mark-dark.png', 'favicon.ico', 'favicon-dark.ico']) {
  await copyFile(join(root, 'apps/web/public', file), join(media, file))
}
for (const file of ['reading', 'writing', 'graph', 'canvas', 'night', 'mobile', 'search', 'tasks']) {
  await copyFile(join(root, 'docs/screenshots', file + '.jpg'), join(media, file + '.jpg'))
}
await copyFile(join(root, 'docs/screenshots/Field-atlas.zip'), join(media, 'Field-atlas.zip'))
for (const font of ['inter', 'newsreader']) {
  const folder = join(root, 'node_modules/@fontsource-variable', font)
  await copyFile(join(folder, 'LICENSE'), join(media, font + '-licence.txt'))
  for (const style of font === 'inter' ? ['normal'] : ['normal', 'italic']) {
    const file = font + '-latin-wght-' + style + '.woff2'
    await copyFile(join(folder, 'files', file), join(media, file))
  }
}
