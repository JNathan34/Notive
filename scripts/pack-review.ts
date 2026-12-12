// Rebuild the private loopback distribution from the same frozen assets as the app.
// Only packaged site files, two server modules, instructions and notices belong here.
import { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { readFile, readdir, mkdir, writeFile, realpath, lstat } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { bytes, decode, sha } from '../packages/core/bytes.ts'
import { launcher } from './standalone.ts'

const root = resolve(import.meta.dirname, '..')
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(version)) throw Error('Check version')
const name = 'Notive-' + version
const target = resolve(process.argv[2] || join(root, '.private-build', 'Portable'))
const files = new Map<string, Uint8Array>()
const add = (key: string, data: Uint8Array) => {
  if (files.has(key) || !/^[\w./-]+$/.test(key) || key.split('/').some((s) => !s || s.startsWith('.')))
    throw Error('Invalid file in the build')
  files.set(key, data)
}
async function inventory(path: string) {
  const dir = join(root, path)
  if ((await realpath(dir)) !== dir) throw Error('Linked directories are not supported')
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const key = path + '/' + entry.name
    if (entry.isDirectory()) await inventory(key)
    else if (entry.isFile()) {
      const file = join(root, key)
      if ((await lstat(file)).nlink !== 1 || (await realpath(file)) !== file)
        throw Error('Linked files are not supported')
      add(key, await readFile(file))
    } else throw Error('Unsupported build entry')
  }
}
for (const dir of ['apps/web/dist', 'apps/site/dist']) await inventory(dir)
for (const path of ['scripts/serve.mjs', 'scripts/local-http.mjs'])
  add(path, await readFile(join(root, path)))
const required = (key: string) => {
  const data = files.get(key)
  if (!data) throw Error('Missing ' + key + '. Run npm run build first.')
  return data
}
for (const key of [
  'apps/web/dist/index.html',
  'apps/web/dist/sw.js',
  'apps/site/dist/index.html',
  'apps/site/dist/help/index.html',
  'apps/site/dist/media/Field-atlas.zip',
])
  required(key)
add('THIRD-PARTY-NOTICES.txt', required('apps/web/dist/notices.txt'))
const page = 'apps/web/dist/index.html'
const sw = 'apps/web/dist/sw.js'
const html = decode(required(page)).replace(
  '<head>',
  '<head>\n    <meta name="folio-local" content="1" />',
)
if (!html.includes('name="folio-local"')) throw Error('Expected an application document')
files.set(page, bytes(html))
// The index differs from the server edition, so do not reuse that edition's offline cache.
const oldWorker = decode(required(sw))
const digest = await sha(html + '\n' + oldWorker)
const worker = oldWorker.replace(
  /const NAME = 'folio-shell-[a-f0-9]+'/,
  "const NAME = 'folio-shell-portable-" + digest.slice(0, 18) + "'",
)
if (worker === oldWorker) throw Error('Expected the production offline worker')
files.set(sw, bytes(worker))
const guide = [
  'Notive ' + version + ' | Private portable review',
  '',
  'For everyday use open https://notive.plexpoint.uk/app/ or use your Windows or Android review installer. No developer tools are needed there.',
  '',
  'This optional portable build runs on Node.js 26. Pick one way to start it.',
  '  One-file launcher   node ' + name + '.mjs --verify',
  '                      node ' + name + '.mjs',
  '  Extracted ZIP       node scripts/serve.mjs',
  '',
  'Open http://127.0.0.1:4173/ in the same browser profile each time. Wait for Ready offline.',
  'The guide is at http://127.0.0.1:4173/welcome/help/ while the server is running. Stop with Ctrl+C.',
  'Only the loopback interface is used. There are no accounts, sync server or MCP in this package.',
  'If you used an earlier Folio launcher at this address, export each vault there first. Test upgrades in a fresh browser profile.',
  '',
  'The app ZIP contains software only. Your vault lives in browser storage at this exact address.',
  'Changing the port or profile hides it. Clearing site data can erase it. Keep regular Export vault ZIPs elsewhere.',
  'Restore into a new vault, inspect the notes and attachments and keep the original until you have compared them.',
  '',
  'Compare SHA-256 values against a trusted copy of SHA256SUMS before running anything. The built-in check only detects accidental damage.',
  'See THIRD-PARTY-NOTICES.txt in the ZIP. No redistribution licence has been selected.',
  '',
].join('\n')
add('START-HERE.txt', bytes(guide))
async function sums(entries: Map<string, Uint8Array>) {
  let content = ''
  for (const key of Array.from(entries.keys()).sort())
    content += (await sha(entries.get(key)!)) + '  ' + key + '\n'
  return bytes(content)
}
add('SHA256SUMS', await sums(files))
const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
for (const key of Array.from(files.keys()).sort()) {
  await writer.add(key, new Uint8ArrayReader(required(key)), {
    level: 9,
    lastModDate: new Date(2026, 0, 1, 0, 0, 0),
    extendedTimestamp: false,
    dataDescriptor: false,
  })
}
const zip = new Uint8Array(await writer.close())
const script = await launcher(
  zip,
  decode(required('scripts/local-http.mjs')),
  await readFile(join(root, 'scripts/memory.mjs.txt'), 'utf8'),
  Buffer.from(zip).toString('base64'),
)
const out = new Map<string, Uint8Array>([
  [name + '-local.zip', zip],
  [name + '.mjs', bytes(script)],
  ['START-HERE.txt', bytes(guide)],
])
out.set('SHA256SUMS', await sums(out))
await mkdir(target, { recursive: true })
for (const [file, data] of out) {
  const path = join(target, file)
  try {
    await writeFile(path, data, { flag: 'wx' })
  } catch (e) {
    if (
      (e as NodeJS.ErrnoException).code !== 'EEXIST' ||
      !(await lstat(path)).isFile() ||
      !(await readFile(path)).equals(data)
    )
      throw Error('Select a fresh output directory. Existing files are never replaced.')
  }
}
console.log('Packed ' + files.size + ' verified paths into ' + target)
