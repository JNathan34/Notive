import { ZipWriter, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js'
export async function samplePackage(missing = false, extra?: string) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const files = [
    'apps/web/dist/index.html',
    'apps/web/dist/sw.js',
    'apps/web/dist/manifest.webmanifest',
    'THIRD-PARTY-NOTICES.txt',
    'scripts/serve.mjs',
  ]
  if (!missing) files.push('START-HERE.txt')
  if (extra) files.push(extra)
  for (const path of files) await writer.add(path, new TextReader('test asset ' + path))
  return new Uint8Array(await writer.close())
}
