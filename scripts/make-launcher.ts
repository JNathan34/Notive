import { readFile, writeFile } from 'node:fs/promises'
import { launcher } from './standalone.ts'
const [file, output] = process.argv.slice(2)
if (!file || !output?.endsWith('.mjs'))
  throw Error('Supply a portable ZIP path and a fresh .mjs output path.')
const archive = await readFile(file)
const template = (name: string) => readFile(new URL('./' + name, import.meta.url), 'utf8')
const script = await launcher(
  new Uint8Array(archive),
  await template('local-http.mjs'),
  await template('memory.mjs.txt'),
  archive.toString('base64'),
)
await writeFile(output, script, { flag: 'wx' })
