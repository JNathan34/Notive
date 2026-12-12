// Loopback-only server for an already built PWA. No API, proxy or upload routes.
import { readFile, readdir, realpath, lstat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, extname, resolve } from 'node:path'
import { serve, contentTypes } from './local-http.mjs'
const root = resolve(fileURLToPath(new URL('../apps/web/dist/', import.meta.url)))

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
const site = resolve(fileURLToPath(new URL('../apps/site/dist/', import.meta.url)))
if (existsSync(site)) await inventory(site, '/welcome/')
if (!paths.has('/index.html')) throw Error('Build the PWA first.')

serve(async (path) => {
  const file = paths.get(path)
  if (!file) return
  const st = await lstat(file)
  if (!st.isFile() || st.nlink !== 1 || (await realpath(file)) !== file)
    throw Error('Unsafe build file.')
  return readFile(file)
})
