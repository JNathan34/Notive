import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { productionNotices } from '../../scripts/notices.ts'
const workspace = fileURLToPath(new URL('../../', import.meta.url))
const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version
export default defineConfig({
  define: { 'import.meta.env.NOTIVE_VERSION': JSON.stringify(version) },
  plugins: [
    {
      name: 'notive-notices',
      async generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'notices.txt',
          source: await productionNotices(workspace),
        })
      },
      configureServer(server) {
        server.middlewares.use('/notices.txt', (_request, response, next) => {
          void productionNotices(workspace)
            .then((text) => {
              response.setHeader('Content-Type', 'text/plain; charset=utf-8')
              response.end(text)
            })
            .catch(next)
        })
      },
    },
  ],
  root: fileURLToPath(new URL('.', import.meta.url)),
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:4180' } },
  },
  preview: { port: 4173, strictPort: true },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    emptyOutDir: true,
    assetsInlineLimit: 2048,
  },
})
