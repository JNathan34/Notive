import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { androidNotices } from './android-notices.mjs'

const root = resolve(import.meta.dirname, '..')
const source = resolve(root, '../apps/web/dist')
const output = resolve(root, 'dist')
const images = new Set([
  'apple-touch-icon.png',
  'favicon-dark.ico',
  'favicon.ico',
  'icon-192.png',
  'icon-512.png',
  'mark-dark.png',
  'mark-light.png',
])
const html = (await readFile(resolve(source, 'index.html'), 'utf8')).replace(
  /<link rel="manifest"[^>]*>/g,
  '',
)
const entry = html.match(/<script type="module"[^>]* src="\/(assets\/[\w.-]+\.js)"/)?.[1]
if (!html.includes('<head>') || !html.includes('id="root"') || !entry) {
  throw Error('Build the application before staging the native bundle.')
}
if (!(await readFile(resolve(source, entry), 'utf8')).includes('NotiveMobile')) {
  throw Error('The web application is missing the installed-device adapter. Rebuild it first.')
}
// Only the bundled editor can execute scripts on the privileged native origin.
// Capacitor initializes at document start, before this policy and the application.
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https: blob:",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ')
const head =
  '<head>\n<meta http-equiv="Content-Security-Policy" content="' +
  policy +
  '">\n<script src="/native-shell.js"></script>'
// Match MainActivity.bundledPath(). Do not bring a service worker, a marketing
// site, source maps, nested paths or alternate HTML entry points into the app.
async function copyAssets(folder = '') {
  const from = resolve(source, folder)
  const to = resolve(output, folder)
  await mkdir(to, { recursive: true })
  for (const item of await readdir(from, { withFileTypes: true })) {
    if (item.isSymbolicLink()) throw Error('Unexpected link in web build.')
    if (!folder && item.isDirectory() && ['assets', 'brand'].includes(item.name)) {
      await copyAssets(item.name)
      continue
    }
    if (!folder && !images.has(item.name)) continue
    if (item.name.endsWith('.map')) continue
    if (
      !item.isFile() ||
      !/^[a-zA-Z0-9_][\w.-]*\.(?:css|m?js|png|ico|svg|woff2|webp|jpg)$/.test(item.name)
    ) {
      throw Error('Unsupported packaged asset. Review the native path and content policies.')
    }
    await copyFile(resolve(from, item.name), resolve(to, item.name))
  }
}
const notices = await androidNotices(source)
await rm(output, { recursive: true, force: true })
await copyAssets()
for (const file of ['native-shell.js', 'upgrade.html']) {
  await copyFile(resolve(root, 'shell', file), resolve(output, file))
}
await writeFile(resolve(output, 'notices.txt'), notices)
await writeFile(resolve(output, 'index.html'), html.replace('<head>', head))
