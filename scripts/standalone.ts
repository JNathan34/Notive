// Builds a small loopback launcher around a trusted local distribution ZIP.
// Deliberately accepts only the packaging layout and stored or deflated assets.
import { ZipReader, Uint8ArrayReader } from '@zip.js/zip.js'
import { sha } from '../packages/core/bytes.ts'

export type Section = [path: string, offset: number, length: number, method: 0 | 8, size: number]
const prefix = 'apps/web/dist/'
const website = 'apps/site/dist/'
const notes = ['START-HERE.txt', 'THIRD-PARTY-NOTICES.txt']
export async function sections(zip: Uint8Array<ArrayBuffer>) {
  const reader = new ZipReader(new Uint8ArrayReader(zip), { useWebWorkers: false })
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const rows: Section[] = []
  const seen = new Set<string>()
  let total = 0
  try {
    for (const entry of await reader.getEntries()) {
      const { filename, compressedSize, uncompressedSize, compressionMethod, offset } = entry
      if (entry.directory) continue
      const path = filename.startsWith(prefix)
        ? filename.slice(prefix.length)
        : filename.startsWith(website)
          ? 'welcome/' + filename.slice(website.length)
          : notes.includes(filename)
            ? filename
            : undefined
      if (!path) continue
      if (
        !/^[a-zA-Z0-9_./-]+\.(?:html|css|m?js|json|webmanifest|svg|ico|png|jpe?g|webp|woff2?|ttf|wasm|txt|zip)$/.test(
          path,
        ) ||
        (path.endsWith('.zip') && path !== 'welcome/media/Field-atlas.zip') ||
        path.split('/').some((s) => !s || s.startsWith('.')) ||
        seen.has(path) ||
        entry.encrypted
      )
        throw Error('Unsupported portable asset name.')
      seen.add(path)
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true)
      if (
        view.getUint32(offset, true) !== 0x04034b50 ||
        start + compressedSize > zip.byteLength ||
        (compressionMethod !== 8 && compressionMethod !== 0)
      )
        throw Error('Unexpected archive layout.')
      total += uncompressedSize
      if (total > 64 * 1024 * 1024) throw Error('The portable build exceeds its memory budget.')
      rows.push(['/' + path, start, compressedSize, compressionMethod, uncompressedSize])
    }
  } finally {
    await reader.close()
  }
  if (!['index.html', 'sw.js', 'manifest.webmanifest', ...notes].every((name) => seen.has(name)))
    throw Error('Incomplete application package.')
  return rows
}
export async function launcher(
  zip: Uint8Array<ArrayBuffer>,
  serverSource: string,
  runtimeSource: string,
  base64: string,
) {
  const rows = await sections(zip)
  const expected = await sha(zip)
  const lines = base64.match(/.{1,128}/g)
  if (!lines || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw Error('Invalid encoded archive.')
  return [
    '// Notive portable build. Run node Notive.mjs with Node 26.',
    '// Use node Notive.mjs --verify to check the archive without starting the local server.',
    serverSource,
    'const expected = ' + JSON.stringify(expected),
    'const sections = ' + JSON.stringify(rows),
    'const encoded = `',
    ...lines,
    '`',
    runtimeSource,
  ].join('\n')
}
