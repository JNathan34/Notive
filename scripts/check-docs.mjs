// Offline consistency check. Only repository-relative links are followed.
// No external URLs, network tokens, account settings or user documents are required.
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import { posix, resolve } from 'node:path'
import { marked } from 'marked'
import { brand } from '../packages/ui/brand.ts'
const root = resolve(import.meta.dirname, '..')
const read = (p) => readFile(resolve(root, p), 'utf8')
const json = async (p) => JSON.parse(await read(p))
const docs = []
for (const dir of ['.', 'docs', 'apps/desktop', 'mobile/store', '.github']) {
  for (const file of await readdir(resolve(root, dir)))
    if (file.endsWith('.md')) docs.push(posix.join(dir, file))
}
const problems = []
const headings = new Map()
const links = []
for (const doc of docs) {
  const anchors = new Set()
  const tokens = marked.lexer(await read(doc))
  marked.walkTokens(tokens, (t) => {
    if (t.type === 'heading') {
      const key = t.text
        .toLowerCase()
        .replace(/<[^>]*>/g, '')
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/ /g, '-')
      let tag = key
      for (let i = 1; anchors.has(tag); i++) tag = key + '-' + i
      anchors.add(tag)
    }
    if (t.type === 'link' || t.type === 'image') links.push([doc, t.href])
    if (t.type === 'html')
      for (const m of t.text.matchAll(/\b(?:srcset|src|href)="([^"]+)"/gi)) links.push([doc, m[1]])
  })
  headings.set(doc, anchors)
}
const children = new Map()
let local = 0
for (const [doc, link] of links) {
  if (/^(https?:|mailto:)/i.test(link)) continue
  local++
  try {
    const [path, anchor] = decodeURIComponent(link).split('#')
    const name = path ? posix.normalize(posix.join(posix.dirname(doc), path)).replace(/\/$/, '') : doc
    assert.ok(!name.startsWith('../') && !path.startsWith('/') && !path.includes('\\'))
    let dir = '.'
    for (const piece of name.split('/')) {
      if (!children.has(dir)) children.set(dir, await readdir(resolve(root, dir)))
      assert.ok(children.get(dir).includes(piece), 'Incorrect path or case')
      dir = posix.join(dir, piece)
    }
    const target = (await stat(resolve(root, name))).isDirectory()
      ? posix.join(name, 'README.md')
      : name
    if (anchor && target.endsWith('.md'))
      assert.ok(headings.get(target)?.has(anchor), 'Missing heading')
  } catch (e) {
    problems.push(doc + ' → ' + link + ' (' + e.message.split('\n')[0] + ')')
  }
}
if (problems.length) throw Error('Broken documentation links\n' + problems.join('\n'))
console.log(
  docs.length + ' Markdown files and ' + local + ' local links verified with exact spelling and case.',
)
const manifest = await json('apps/web/public/manifest.webmanifest')
const win = await json('apps/desktop/src-tauri/tauri.conf.json')
const mobile = await json('mobile/capacitor.config.json')
const cf = await json('cloudflare/wrangler.jsonc')
const { version } = await json('package.json')
for (const label of [manifest.short_name, win.productName, win.app.windows[0].title, mobile.appName])
  assert.equal(label, brand.name)
assert.equal(manifest.theme_color, brand.accent)
assert.equal(manifest.background_color, brand.canvas)
assert.equal(manifest.start_url, '/app/')
assert.equal(manifest.id, '/')
assert.equal(cf.vars.PUBLIC_ORIGIN, brand.hostedOrigin)
assert.equal(win.identifier, 'local.folio.workspace')
assert.equal(mobile.appId, 'io.github.jnathan34.folio')
assert.equal(win.version, version)
for (const file of [
  'mobile/package.json',
  'cloudflare/package.json',
  'apps/desktop/tools/package.json',
])
  assert.equal((await json(file)).version, version, file)
assert.ok((await read('apps/desktop/src-tauri/Cargo.toml')).includes('version = "' + version + '"'))
assert.ok((await read('mobile/android/app/build.gradle')).includes('versionName "' + version + '"'))
const res = 'mobile/android/app/src/main/res/'
assert.ok((await read(res + 'values/strings.xml')).includes('name="app_name">' + brand.name + '<'))
assert.ok((await read(res + 'values/styles.xml')).includes(brand.accent.toUpperCase()))
assert.ok((await read(res + 'values-night/colors.xml')).includes(brand.darkAccent.toUpperCase()))
for (const icon of manifest.icons) {
  const file = await readFile(resolve(root, 'apps/web/public', icon.src.slice(1)))
  assert.equal(file.toString('ascii', 1, 4), 'PNG')
  assert.equal(file.readUInt32BE(16) + 'x' + file.readUInt32BE(20), icon.sizes)
}
const api = await json('docs/openapi.json')
const operations = Object.values(api.paths).flatMap((path) =>
  Object.keys(path).filter((key) => /^(get|post|put|patch|delete)$/i.test(key)),
).length
assert.ok((await read('docs/API.md')).includes(operations + ' versioned operations'))
console.log(
  'Brand, platform IDs, version ' +
    version +
    ', PWA icons, hosted origin and ' +
    operations +
    ' API operations matched.',
)
