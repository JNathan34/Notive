// The local preview does not proxy requests, accept uploads or listen on the network.
import { createServer } from 'node:http'
import { extname } from 'node:path'
const port = Number(process.env.FOLIO_PREVIEW_PORT || 4173)
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('Choose a local port between 1024 and 65535.')
export const contentTypes = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
  '.json': 'application/json',
}

export function serve(read) {
  const host = '127.0.0.1',
    origin = 'http://' + host + ':' + port
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; worker-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; frame-src 'self' blob:; connect-src 'self' https: blob:",
    )
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-cache')
    const stop = (code, message) => {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(message)
    }
    if (req.headers.host !== host + ':' + port)
      return stop(403, 'Use the local address printed by Notive.')
    if (!['GET', 'HEAD'].includes(req.method))
      return stop(405, 'This build serves local app files only.')
    try {
      const url = new URL(req.url, origin)

      if (url.origin !== origin) return stop(404, 'No server API in this build.')
      const path =
        url.pathname === '/' || url.pathname === '/app/'
          ? '/index.html'
          : url.pathname.startsWith('/welcome/') && url.pathname.endsWith('/')
            ? url.pathname + 'index.html'
            : url.pathname
      const file = await read(path)
      if (!file) return stop(404, 'No such app asset.')
      const type = contentTypes[extname(path)]
      if (!type) return stop(404, 'Unsupported resource type.')
      if (type === 'application/zip') {
        if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']))
          return stop(403, 'Open the loopback link directly.')
        res.setHeader(
          'Content-Disposition',
          path === '/welcome/media/Field-atlas.zip'
            ? 'attachment; filename="Field-atlas.zip"'
            : 'attachment; filename="Notive-local.zip"',
        )
      }
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': file.byteLength })
      res.end(req.method === 'GET' ? file : undefined)
    } catch {
      stop(500, 'Could not read application asset.')
    }
  })
  server.on('error', () => {
    console.error('Cannot bind the loopback port. Close any existing Notive preview using that port.')
    process.exitCode = 1
  })
  server.listen(port, host, () =>
    console.log(
      'Open ' +
        origin +
        ' in this browser. Always return to this exact address to use the same local vaults.',
    ),
  )
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())

  return server
}
