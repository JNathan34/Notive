import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

type LockEntry = {
  version?: string
  dev?: boolean
  link?: boolean
  optional?: boolean
  devOptional?: boolean
  license?: string
}

// Preserve the licences shipped in the pinned tarballs, including the original
// copyright lines. Two packages link to their licences instead of shipping them.
const supplemental: Record<string, string> = {
  'abstract-logging@2.0.1': 'https://jsumners.mit-license.org/license.txt',
  'marked-footnote@1.4.0':
    'https://github.com/bent10/marked-extensions/blob/faab750f00af4788397948286fb8f7fe0c929a7e/license',
}
export const noticeTitle = 'Notive · Third-party notices'
export async function productionNotices(root: string) {
  const read = (file: string) => readFile(join(root, file), 'utf8')
  const lock = JSON.parse(await read('package-lock.json')) as { packages: Record<string, LockEntry> }
  const sections = new Map<string, string>()
  for (const [path, pin] of Object.entries(lock.packages)) {
    if (!path.startsWith('node_modules/') || pin.dev || pin.link || pin.optional || pin.devOptional)
      continue
    const pkg = JSON.parse(await read(path + '/package.json')) as { name: string; version: string }
    if (!pkg.name || pkg.version !== pin.version)
      throw Error('Install the reviewed lockfile before building notices.')
    const key = pkg.name + '@' + pkg.version
    if (sections.has(key)) continue
    const documents = (await readdir(join(root, path), { withFileTypes: true }))
      .filter((f) => f.isFile() && /^(?:licen[cs]e|copying|notice|copyright)(?:$|[. _-])/i.test(f.name))
      .map((f) => f.name)
      .sort()
    const files = await Promise.all(documents.map((f) => read(path + '/' + f)))
    if (supplemental[key])
      files.push(
        supplemental[key] +
          '\n\n' +
          (await read('scripts/notices/' + pkg.name + '-' + pkg.version + '.txt')),
      )
    if (!files.length || files.some((f) => !f.trim() || f.includes('\0')))
      throw Error('Review missing or unreadable notices for ' + key)
    if (pkg.name === 'elkjs') {
      if (pkg.version !== '0.11.1')
        throw Error('Update the exact elkjs source reference before packaging.')
      files.unshift(
        'The source of the ELK layout port is available under EPL-2.0.\nhttps://github.com/kieler/elkjs/tree/572e73323791d05f09b0815ff639af2b67f202ab\nhttps://github.com/eclipse-elk/elk\nhttps://registry.npmjs.org/elkjs/-/elkjs-0.11.1.tgz',
      )
    }
    sections.set(
      key,
      [
        key + ' · ' + (pin.license ?? 'See notice'),
        'https://www.npmjs.com/package/' + pkg.name + '/v/' + pkg.version,
        ...files,
      ].join('\n\n'),
    )
  }
  for (const name of [
    'react',
    'lucide-react',
    '@fontsource-variable/newsreader',
    '@fontsource-variable/inter',
    'elkjs',
    'katex',
    'pdfjs-dist',
    '@zip.js/zip.js',
  ]) {
    if (![...sections.keys()].some((key) => key.startsWith(name + '@')))
      throw Error('Missing runtime notice for ' + name)
  }
  const header =
    noticeTitle +
    '\n\nThis inventory covers the required npm dependencies of the shared app and server. Some components run only on the server. Each notice applies to its named component. The private Notive application has no public distribution licence.'
  return (
    [header, ...[...sections.keys()].sort().map((key) => sections.get(key)!)].join(
      '\n\n────────────\n\n',
    ) + '\n'
  )
}
