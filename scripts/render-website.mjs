// Reuse the same static renderer for ordinary pages and the signed release page.
// No server-side rendering, account lookup or browser script is needed to download a build.
import { resolve } from 'node:path'
import { createServer } from 'vite'

export async function renderWebsite(downloads = [], artwork) {
  const root = resolve(import.meta.dirname, '..')
  const vite = await createServer({
    root,
    configFile: false,
    cacheDir: resolve(root, 'node_modules/.vite-site'),
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  })
  try {
    const { generate } = await vite.ssrLoadModule('/apps/site/pages.tsx')
    if (artwork) {
      const { Landscape } = await vite.ssrLoadModule('/packages/ui/Landscape.tsx')
      await artwork(Landscape)
    }
    return generate(downloads)
  } finally {
    await vite.close()
  }
}
