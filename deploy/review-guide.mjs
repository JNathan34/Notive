// Build the private offline manual, never included in the public website.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { posix, resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { marked, Renderer } from 'marked'
import { brand } from '../packages/ui/brand.ts'
import { anchorFor } from '../scripts/doc-anchor.mjs'

if (!process.argv[2]) throw Error('Choose a new guide directory in the private review folder.')
const output = resolve(process.argv[2])
const root = resolve(import.meta.dirname, '..')
const get = (file) => readFile(join(root, file))
const embed = async (file, mime) => 'data:' + mime + ';base64,' + (await get(file)).toString('base64')
const version = JSON.parse(await get('package.json')).version
const groups = ['Getting started', 'Hosting and access', 'Release review']
const pages = [
  ['User guide', 'docs/GUIDE.md', 'index'],
  ['Windows', 'apps/desktop/README.md', 'windows'],
  ['Android', 'docs/MOBILE.md', 'android'],
  ['Portable app', 'docs/PORTABLE.md', 'portable'],
  ['Private server', 'docs/HOSTING.md', 'server'],
  ['Cloudflare', 'docs/CLOUDFLARE.md', 'cloudflare'],
  ['Connect providers', 'docs/SETUP.md', 'setup'],
  ['App updates', 'docs/UPDATES.md', 'updates'],
  ['Cloud storage', 'docs/CLOUD.md', 'providers'],
  ['Assistant access', 'docs/MCP.md', 'mcp'],
  ['Security', 'SECURITY.md', 'security'],
  ['Review packages', 'docs/RELEASE.md', 'release'],
  ['Windows builds', 'apps/desktop/BUILD.md', 'build'],
  ['Android listing', 'mobile/store/README.md', 'store'],
  ['Roadmap', 'docs/ROADMAP.md', 'roadmap'],
]
const group = (i) => (i < 4 ? 0 : i < 11 ? 1 : 2)
const local = new Map(pages.map(([, file, slug]) => [file, slug + '.html']))
const escape = (x) =>
  x.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const sourceBase = 'https://github.com/JNathan34/Notive/'
const anchorIndex = new Map()
const checks = []
const sample = brand.hostedOrigin + '/welcome/media/Field-atlas.zip'
function route(doc, href) {
  if (href === sample || href.endsWith('/docs/screenshots/Field-atlas.zip'))
    return '../Evidence/Field-atlas.zip'
  if (/^https?:\/\//.test(href)) {
    const u = new URL(href)
    assert(!u.username && !u.password)
    return href
  }
  const [raw, anchor] = decodeURIComponent(href).split('#')
  const file = raw ? posix.join(posix.dirname(doc), raw).replace(/\/$/, '') : doc
  assert(!file.startsWith('../') && !raw.startsWith('/') && !raw.includes('\\') && !raw.includes(':'))
  if (file === 'docs/screenshots/Field-atlas.zip') return '../Evidence/Field-atlas.zip'
  const fragment = anchor ? '#' + encodeURIComponent(anchor) : ''
  if (local.has(file)) {
    if (anchor) checks.push([file, anchor])
    return (file === doc && fragment ? '' : local.get(file)) + fragment
  }
  return (
    sourceBase +
    (raw.endsWith('/') ? 'tree' : 'blob') +
    '/main/' +
    file.split('/').map(encodeURIComponent).join('/') +
    fragment
  )
}
const base = {
  version,
  icon: await embed('apps/web/public/mark-light.png', 'image/png'),
  dark: await embed('apps/web/public/mark-dark.png', 'image/png'),
  inter: await embed('apps/site/dist/media/inter-latin-wght-normal.woff2', 'font/woff2'),
  news: await embed('apps/site/dist/media/newsreader-latin-wght-normal.woff2', 'font/woff2'),
}
const pictures = new Map()
for (const name of ['onboarding', 'review']) {
  const file = 'docs/screenshots/' + name + '.jpg'
  pictures.set(file, await embed(file, 'image/jpeg'))
}
const template = (await get('deploy/guide.html')).toString()
const built = new Map()
for (const [i, [name, doc, slug]] of pages.entries()) {
  const anchors = new Set()
  const nav = pages
    .map(
      ([label, , target], at) =>
        (at === 0 || group(at) !== group(at - 1) ? '<p>' + escape(groups[group(at)]) + '</p>' : '') +
        '<a href="' +
        target +
        '.html"' +
        (name === label ? ' aria-current="page"' : '') +
        '>' +
        escape(label) +
        '</a>',
    )
    .join('')
  const topics = []
  const renderer = new Renderer()
  // Report completed and pending items as text, since the handbook is read-only.
  renderer.checkbox = ({ checked }) =>
    '<strong class="status">' + (checked ? 'Complete' : 'Pending') + '</strong> '
  renderer.heading = function ({ tokens, depth, text }) {
    const anchor = anchorFor(text, anchors)
    const label = this.parser.parseInline(tokens)
    if (depth === 2) topics.push('<a href="#' + anchor + '">' + label + '</a>')
    return '<h' + depth + ' id="' + anchor + '">' + label + '</h' + depth + '>\n'
  }
  renderer.image = function ({ href, text }) {
    const picture = pictures.get(posix.join(posix.dirname(doc), href))
    if (!picture) throw Error('Unsupported screenshot in ' + doc)
    return '<img class="capture" alt="' + escape(text) + '" src="' + picture + '">'
  }
  renderer.link = function ({ href, tokens }) {
    const url = route(doc, href)
    const external = /^https?:/.test(url)
    return (
      '<a href="' +
      escape(url) +
      '"' +
      (external ? ' class="remote"' : '') +
      '>' +
      this.parser.parseInline(tokens) +
      '</a>'
    )
  }
  renderer.html = () => {
    throw Error('Unexpected raw HTML in ' + doc)
  }
  const rich = marked.parse((await get(doc)).toString(), { renderer, async: false })
  const content = rich
    .replaceAll(
      '<table>',
      '<div class="table" role="region" tabindex="0" aria-label="Scrollable table"><table>',
    )
    .replaceAll('</table>', '</table></div>')
  anchorIndex.set(doc, anchors)
  const [next, , after] = pages[(i + 1) % pages.length]
  const end = content.indexOf('</h1>') + 5
  assert(content.startsWith('<h1 ') && end > 5, doc)
  const vars = {
    ...base,
    name: escape(name),
    nav,
    heading: content.slice(0, end),
    content: content.slice(end),
    group: groups[group(i)],
    topics: topics.join(''),
    next: escape(next),
    after: after + '.html',
  }
  const page = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    assert(Object.hasOwn(vars, key), key)
    return vars[key]
  })
  assert(!built.has(slug))
  built.set(slug, page)
}
for (const [doc, anchor] of checks) assert(anchorIndex.get(doc).has(anchor), doc + '#' + anchor)
await mkdir(output)
for (const [slug, page] of built) await writeFile(join(output, slug + '.html'), page, { flag: 'wx' })
console.log(
  'Created',
  built.size,
  'offline chapters and verified',
  checks.length,
  'internal section links.',
)
