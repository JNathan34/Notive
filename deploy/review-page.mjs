// Build the private, offline package index. It is never part of apps/site.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, writeFile, realpath, lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Download, ArrowUpRight, Monitor, Smartphone, Layers, PackageOpen } from 'lucide-react'
import { brand } from '../packages/ui/brand.ts'

const root = resolve(import.meta.dirname, '..')
const read = (file) => readFile(join(root, file))
const version = JSON.parse(await read('package.json')).version
if (!process.argv[2]) throw Error('Choose the assembled private review directory.')
const kit = await realpath(process.argv[2])
const icon = (component) =>
  renderToStaticMarkup(createElement(component, { 'aria-hidden': true, size: 20, strokeWidth: 1.7 }))
const assets = async (file, type) => 'data:' + type + ';base64,' + (await read(file)).toString('base64')
const art = (file) => assets('apps/web/public/' + file, 'image/png')
const font = (name) => assets('apps/site/dist/media/' + name + '-latin-wght-normal.woff2', 'font/woff2')
const trusted = new Map(
  (await read('docs/review-' + version + '.sha256'))
    .toString()
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const [digest, path, extra] = line.split('  ')
      if (!/^[a-f0-9]{64}$/.test(digest) || !path || extra !== undefined)
        throw Error('Bad release checksum')
      return [path, digest]
    }),
)
const files = {
  x64: ['Windows/Notive_' + version + '_x64-setup.exe', 'Windows x64'],
  arm: ['Windows/Notive_' + version + '_arm64-setup.exe', 'Windows ARM64'],
  phone: ['Mobile/Notive-' + version + '-review.apk', 'Android APK'],
  local: ['Portable/Notive-' + version + '-local.zip', 'Portable ZIP'],
  amd64: ['Docker/amd64/Notive-' + version + '-linux-amd64.tar.gz', 'Linux x64'],
  linuxArm: ['Docker/arm64/Notive-' + version + '-linux-arm64.tar.gz', 'Linux ARM64'],
}
const supporting = [
  'Mobile/Notive-' + version + '-unsigned.aab',
  'Mobile/Testing/Notive-' + version + '-androidTest.apk',
  'Portable/Notive-' + version + '.mjs',
]
if (trusted.size !== Object.keys(files).length + supporting.length)
  throw Error('Incomplete review checksum list')
async function verify(path) {
  const file = join(kit, path)
  if ((await realpath(file)) !== file) throw Error('Unexpected link for ' + path)
  const stat = await lstat(file)
  if (!stat.isFile()) throw Error('Expected a file at ' + path)
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  const digest = hash.digest('hex')
  if (trusted.get(path) !== digest) throw Error('Use the exact reviewed package for ' + path)
  return { digest, bytes: stat.size, size: (stat.size / 1048576).toFixed(1) + ' MiB' }
}
for (const path of supporting) await verify(path)
const sample = join(kit, 'Evidence/Field-atlas.zip')
if (
  (await realpath(sample)) !== sample ||
  !(await readFile(sample)).equals(await read('docs/screenshots/Field-atlas.zip'))
)
  throw Error('The Field atlas ZIP must match the reviewed sample.')
const links = {}
const sums = []
for (const [slot, [path, title]] of Object.entries(files)) {
  const { digest, bytes, size } = await verify(path)
  links[slot] =
    '<a class="download" download href="' +
    path +
    '">' +
    icon(Download) +
    '<span>' +
    title +
    '</span><small>' +
    size +
    '</small></a>'
  sums.push(
    `<div data-file="${path.split('/').at(-1)}" data-bytes="${bytes}"><dt>${title}</dt><dd><code>${digest}</code></dd></div>`,
  )
}
const checker = (await read('deploy/review-verify.js')).toString().replaceAll('\r\n', '\n').trim()
if (/<\/script/i.test(checker)) throw Error('Unexpected closing tag in offline check')
const tokens = {
  checker: '<script>' + checker + '</script>',
  scriptHash: createHash('sha256').update(checker).digest('base64'),
  version,
  origin: brand.hostedOrigin,
  icon: await art('mark-light.png'),
  dark: await art('mark-dark.png'),
  inter: await font('inter'),
  news: await font('newsreader'),
  arrow: icon(ArrowUpRight),
  monitor: icon(Monitor),
  phoneIcon: icon(Smartphone),
  box: icon(PackageOpen),
  layers: icon(Layers),
  screen: await assets('docs/screenshots/Notive-Windows-Split.png', 'image/png'),
  sums: sums.join(''),
  ...links,
}
const html = (await read('deploy/review-page.html'))
  .toString()
  .replace(/\{\{(\w+)\}\}/g, (_, token) => {
    if (!Object.hasOwn(tokens, token)) throw Error('Unknown page value ' + token)
    return tokens[token]
  })
for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
  if (href.startsWith('#') || href.startsWith('https://') || href.startsWith('data:')) continue
  if (!/^[A-Za-z0-9._/-]+$/.test(href) || href.includes('..')) throw Error('Invalid local link')
  if (!(await lstat(join(kit, href))).isFile()) throw Error('Missing guide or file ' + href)
}
await writeFile(join(kit, 'START-HERE.html'), html, { flag: 'wx' })
console.log(
  'Wrote the private package index after checking all links, nine package digests and the sample.',
)
