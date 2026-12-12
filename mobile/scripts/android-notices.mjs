import { lstat, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const mobile = resolve(import.meta.dirname, '..')
const manifest = JSON.parse(await readFile(resolve(mobile, 'package.json'), 'utf8'))

export async function runtimeNotices() {
  const sections = ['Android runtime licences']
  for (const name of ['@capacitor/core', '@capacitor/android']) {
    const folder = resolve(mobile, 'node_modules', name)
    const installed = JSON.parse(await readFile(resolve(folder, 'package.json'), 'utf8'))
    const license = await readFile(resolve(folder, 'LICENSE'), 'utf8')
    if (
      installed.name !== name ||
      installed.version !== manifest.dependencies[name] ||
      !installed.license ||
      !license.trim() ||
      license.includes('\0')
    ) {
      throw Error('Check the installed package version and LICENSE for ' + name)
    }
    sections.push(name + ' ' + installed.version + ' (' + installed.license + ')\n\n' + license)
  }
  return Buffer.from('\n\n' + sections.join('\n\n') + '\n')
}

export async function androidNotices(source) {
  const path = resolve(source, 'notices.txt')
  const metadata = await lstat(path).catch(() => null)
  if (!metadata?.isFile()) throw Error('Build the web notices.txt before packaging Android.')
  const web = await readFile(path)
  if (!web.toString().trim() || web.includes(0)) throw Error('Expected nonempty web notices.')
  return Buffer.concat([web, await runtimeNotices()])
}
