import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const source = resolve(root, '../apps/web/dist')
const output = resolve(root, 'dist')
const html = await readFile(resolve(source, 'index.html'), 'utf8')
if (!html.includes('<head>') || !html.includes('id="root"') || !html.includes('type="module"')) {
  throw Error('Build the application before staging the native bundle.')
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
await rm(output, { recursive: true, force: true })
await mkdir(output, { recursive: true })
for (const item of await readdir(source, { withFileTypes: true })) {
  if (item.isSymbolicLink()) throw Error('Unexpected link in web build.')
  if (
    (item.isDirectory() && ['assets', 'brand'].includes(item.name)) ||
    (item.isFile() && /\.(?:png|ico|svg|webmanifest|woff2)$/.test(item.name))
  ) {
    await cp(resolve(source, item.name), resolve(output, item.name), {
      recursive: true,
      filter: (file) => !file.endsWith('.map'),
    })
  }
}
await cp(resolve(root, 'shell'), output, { recursive: true })
await writeFile(resolve(output, 'index.html'), html.replace('<head>', head))
