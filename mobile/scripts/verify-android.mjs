// Validate the actual Gradle outputs after assembly, including the shrunk release.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { androidNotices, runtimeNotices } from './android-notices.mjs'

const mobile = resolve(import.meta.dirname, '..')
const output = resolve(mobile, 'android/app/build/outputs')
const stage = resolve(mobile, 'dist')
const sdk = resolve(mobile, 'node_modules/@capacitor/android/capacitor/src/main/assets')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const conf = JSON.parse(await readFile(resolve(mobile, 'capacitor.config.json'), 'utf8'))
const payload = new Map()
for (const entry of await readdir(stage, { recursive: true, withFileTypes: true })) {
  if (entry.isDirectory()) continue
  assert(entry.isFile())
  const filename = resolve(entry.parentPath, entry.name)
  const relative = filename.slice(stage.length + 1).replaceAll('\\', '/')
  assert.match(relative, /^(?:(?:assets|brand)\/)?[a-zA-Z0-9_][\w.-]*$/)
  assert(!/\.(?:map|env|pem|key|p12|pfx|jks|keystore|webmanifest)$/i.test(relative))
  assert(!/^(?:sw|service-worker)\.js$/.test(relative))
  if (relative.endsWith('.txt')) assert.equal(relative, 'notices.txt')
  const checksum = hash(await readFile(filename))
  if (process.argv.includes('--current') && relative.startsWith('assets/'))
    assert.equal(
      checksum,
      hash(await readFile(resolve(mobile, '../apps/web/dist', relative))),
      'Re-sync the current web build.',
    )
  payload.set('public/' + relative, checksum)
}
for (const script of ['native-bridge.js', 'display-features.js'])
  payload.set(script, hash(await readFile(resolve(sdk, script))))
for (const stub of ['cordova.js', 'cordova_plugins.js']) payload.set('public/' + stub, hash(''))
const index = await readFile(resolve(stage, 'index.html'), 'utf8')
const notices = await readFile(resolve(stage, 'notices.txt'))
const runtime = await runtimeNotices()
assert(
  notices.length > runtime.length && notices.subarray(-runtime.length).equals(runtime),
  'Missing or stale Android runtime notices.',
)
assert.equal(payload.get('public/notices.txt'), hash(notices))
assert(index.includes('Content-Security-Policy'))
assert(index.includes("script-src 'self'"))
assert(
  index.indexOf('/native-shell.js') > 0 &&
    index.indexOf('/native-shell.js') < index.indexOf('type="module"'),
)
assert.equal(
  payload.get('public/native-shell.js'),
  hash(await readFile(resolve(mobile, 'shell/native-shell.js'))),
)
if (process.argv.includes('--current')) {
  assert(
    notices.equals(await androidNotices(resolve(mobile, '../apps/web/dist'))),
    'Re-sync current web and Android notices.',
  )
  const source = await readFile(resolve(mobile, '../apps/web/dist/index.html'), 'utf8')
  const boot = source.match(/src="(\/assets\/[\w.-]+\.js)"/)?.[1]
  assert(boot && index.includes(boot), 'Re-sync the current web build.')
}

async function verify(filename, base) {
  const bytes = await readFile(resolve(output, filename))
  const reader = new ZipReader(new Uint8ArrayReader(bytes))
  const expected = new Map(payload)
  let config = false
  let plugins = false
  const prefix = base + 'assets/'
  try {
    const entries = await reader.getEntries()
    assert(
      entries.some(
        (item) => item.filename === base + 'classes.dex' || item.filename === base + 'dex/classes.dex',
      ),
    )
    for (const entry of entries) {
      const name = entry.filename
      if (entry.directory) continue
      if (base)
        assert(!/^META-INF\/[^/]+\.(?:RSA|DSA|EC|SF)$/i.test(name), 'Expected an unsigned review AAB.')
      assert(!/\.(?:keystore|jks|pem|p12|pfx|key)$|(?:^|\/)\.env(?:$|\.)/i.test(name))
      // No native ABI split or bundled device library is needed by this app.
      assert(!/^(?:base\/)?lib\/.*\.so$/.test(name))
      if (!name.startsWith(prefix)) continue
      const path = name.slice(prefix.length)
      const asset = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
      if (path === 'capacitor.config.json') {
        assert(!config)
        assert.deepEqual(JSON.parse(Buffer.from(asset).toString()), conf)
        config = true
      } else if (path === 'capacitor.plugins.json') {
        assert(!plugins)
        assert.deepEqual(JSON.parse(Buffer.from(asset).toString()), [])
        plugins = true
      } else {
        assert.equal(hash(asset), expected.get(path), 'Unexpected or stale packaged asset: ' + path)
        expected.delete(path)
      }
    }
    assert(config && plugins)
    assert.deepEqual(Array.from(expected.keys()), [])
    console.log(
      filename + ' matched all ' + payload.size + ' editor and runtime assets. SHA-256 ' + hash(bytes),
    )
  } finally {
    await reader.close()
  }
}

await verify('apk/debug/app-debug.apk', '')
await verify('bundle/release/app-release.aab', 'base/')
