import { readFile, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { format } from 'prettier'
import { openApi, operationKeys } from '../apps/server/openapi.ts'

const file = new URL('../docs/openapi.json', import.meta.url)
const source = JSON.stringify(openApi(), null, 2)
switch (process.argv[2]) {
  case '--write':
    await writeFile(file, await format(source, { parser: 'json', printWidth: 104 }))
    break
  case '--check':
    if (!isDeepStrictEqual(JSON.parse(await readFile(file, 'utf8')), JSON.parse(source)))
      throw Error('Regenerate the HTTP reference with npm run openapi -- --write.')
    console.log('HTTP reference matches all ' + operationKeys().length + ' operations.')
    break
  case undefined:
    console.log(source)
    break
  default:
    throw Error('Choose --write, --check or no option to print the specification.')
}
