import { readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative, resolve, sep } from 'node:path'
const base = resolve('apps/web/dist')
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
const template = await readFile('apps/web/sw.js', 'utf8')
const hash = createHash('sha256').update(template)
for (const path of paths.sort()) hash.update(path).update(await readFile(join(base, path)))
const version = hash.digest('hex').slice(0, 18)
await writeFile(
  join(base, 'sw.js'),
  template
    .replace('__VERSION__', version)
    .replace('/*FILES*/', paths.map((p) => JSON.stringify('/' + p)).join(',')),
)
console.log(`Offline shell ${version}, ${paths.length} public assets`)
