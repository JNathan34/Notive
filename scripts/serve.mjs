// Loopback-only server for an already built PWA. No API, proxy or upload routes.
import { createServer } from 'node:http'
import { readFile, readdir, realpath, lstat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, extname, resolve } from 'node:path'
const root = resolve(fileURLToPath(new URL('../apps/web/dist/', import.meta.url)))
const port = Number(process.env.FOLIO_PREVIEW_PORT || 4173)
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('Choose a local port between 1024 and 65535.')
const contentTypes = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
}
const paths = new Map()
async function inventory(dir, prefix) {
  if ((await realpath(dir)) !== dir) throw Error('Refusing a linked build directory.')
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue
    const path = join(dir, entry.name),
      url = prefix + entry.name
    if (entry.isDirectory()) await inventory(path, url + '/')
    else if (entry.isFile() && Object.hasOwn(contentTypes, extname(path))) paths.set(url, path)
  }
}
await inventory(root, '/')
if (!paths.has('/index.html')) throw Error('Build the PWA first.')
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
    return stop(403, 'Use the local address printed by Folio.')
  if (!['GET', 'HEAD'].includes(req.method)) return stop(405, 'This build serves local app files only.')
  try {
    const url = new URL(req.url, origin)
    const file = paths.get(url.pathname === '/' ? '/index.html' : url.pathname)
    if (!file || url.origin !== origin) return stop(404, 'No server API in this build.')
    const st = await lstat(file)
    if (!st.isFile() || st.nlink !== 1 || (await realpath(file)) !== file)
      return stop(403, 'Unsafe build file.')
    const bytes = await readFile(file)
    res.writeHead(200, { 'Content-Type': contentTypes[extname(file)], 'Content-Length': bytes.length })
    res.end(req.method === 'GET' ? bytes : undefined)
  } catch {
    stop(500, 'Could not read application asset.')
  }
})
server.on('error', () => {
  console.error('Cannot bind the loopback port. Close any existing Folio preview using that port.')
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
