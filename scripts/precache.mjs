import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative, resolve, sep } from 'node:path'
const base = resolve(import.meta.dirname, '../apps/web/dist')
const paths = []
async function list(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) await list(file)
    else if (entry.isFile() && entry.name !== 'sw.js' && !entry.name.endsWith('.map'))
      paths.push(relative(base, file).split(sep).join('/'))
  }
}
await list(base)
export async function precache(target, { homepage = false, protectedReview = false } = {}) {
  const source = await readFile(new URL('../apps/web/sw.js', import.meta.url), 'utf8')
  const template = protectedReview
    ? source.replace('const protectedReview = false', 'const protectedReview = true')
    : source
  if (protectedReview && source === template) throw Error('Missing review cache policy')
  const hash = createHash('sha256').update(template)
  const files = []
  for (const path of paths.sort()) {
    const key = homepage && path === 'index.html' ? '/app/' : '/' + path
    files.push(key)
    hash.update(key).update(await readFile(join(base, path)))
  }
  const version = hash.digest('hex').slice(0, 18)
  await writeFile(
    target,
    template
      .replace('__VERSION__', version)
      .replace('/*FILES*/', files.map((p) => JSON.stringify(p)).join(',')),
  )
  console.log('Offline shell ' + version + ', ' + files.length + ' public assets')
}
if (import.meta.main) await precache(join(base, 'sw.js'))
