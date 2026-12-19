// Validate the shrunk AAB with Gradle's own bundletool. Generate unsigned splits
// only in scratch storage. Synthetic device specs do not measure device behaviour.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'

const exec = promisify(execFile)
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
assert.ok(sdk, 'Set ANDROID_HOME to the installed Android SDK.')
const binary = (name) => (process.platform === 'win32' ? name + '.exe' : name)
const aapt = join(sdk, 'build-tools', '36.0.0', binary('aapt2'))
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', binary('java')) : binary('java')
const android = resolve(import.meta.dirname, '../android')
const bundle = join(android, 'app/build/outputs/bundle/release/app-release.aab')
const mobile = JSON.parse(await readFile(join(android, '../package.json'), 'utf8'))
const cases = [
  [26, 320, ['armeabi-v7a'], ['en-GB']],
  [29, 360, ['arm64-v8a'], ['es-ES']],
  [33, 240, ['x86_64', 'x86'], ['fr-FR', 'en-GB']],
  [35, 420, ['arm64-v8a'], ['en-GB', 'de-DE']],
  [36, 480, ['arm64-v8a', 'armeabi-v7a'], ['ko-KR', 'en-US']],
  [37, 320, ['arm64-v8a'], ['ja-JP', 'en-GB']],
]
async function assets(file, prefix) {
  const reader = new ZipReader(new Uint8ArrayReader(await readFile(file)))
  const digests = new Map()
  try {
    for (const entry of await reader.getEntries()) {
      if (entry.directory || !entry.filename.startsWith(prefix)) continue
      const name = entry.filename.slice(prefix.length)
      if (name === 'dexopt/baseline.prof' || name === 'dexopt/baseline.profm') continue
      assert(!digests.has(name), 'Duplicate asset')
      const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
      digests.set(name, createHash('sha256').update(bytes).digest('hex'))
    }
    return digests
  } finally {
    await reader.close()
  }
}
const scratch = await mkdtemp(join(tmpdir(), 'notive-bundle-'))
try {
  const cp = join(scratch, 'bundletool.args')
  await exec(
    java,
    [
      '-classpath',
      'gradle/wrapper/gradle-wrapper.jar',
      'org.gradle.wrapper.GradleWrapperMain',
      '--offline',
      '--no-daemon',
      '--max-workers=2',
      '--init-script',
      join(import.meta.dirname, 'bundle-classpath.gradle'),
      'notiveBundleToolClasspath',
    ],
    { cwd: android, env: { ...process.env, NOTIVE_BUNDLE_ARGS: cp }, timeout: 240000 },
  )
  const home = join(scratch, 'home')
  const androidUser = join(home, '.android')
  await mkdir(androidUser, { recursive: true })
  const tool = (...args) =>
    exec(java, ['-Duser.home=' + home, '@' + cp, ...args], {
      cwd: scratch,
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, ANDROID_USER_HOME: androidUser, ANDROID_SDK_HOME: home, HOME: home },
    })
  console.log('Using bundletool ' + (await tool('version')).stdout.trim())
  await tool('validate', '--bundle=' + bundle)
  const expected = await assets(bundle, 'base/assets/')
  assert(
    expected.has('public/index.html') &&
      expected.has('public/native-shell.js') &&
      expected.has('capacitor.config.json'),
  )
  const apks = join(scratch, 'release.apks')
  const built = await tool(
    'build-apks',
    '--bundle=' + bundle,
    '--output=' + apks,
    '--aapt2=' + aapt,
    '--max-threads=2',
  )
  assert.match(built.stdout + built.stderr, /won't be signed|will not be signed/i)
  const extract = async ([sdkVersion, screenDensity, supportedAbis, supportedLocales]) => {
    const device = join(scratch, sdkVersion + '.json')
    const dir = join(scratch, String(sdkVersion))
    await writeFile(
      device,
      JSON.stringify({ sdkVersion, screenDensity, supportedAbis, supportedLocales }),
    )
    await tool('extract-apks', '--apks=' + apks, '--device-spec=' + device, '--output-dir=' + dir)
    return dir
  }
  for (const spec of cases) {
    const dir = await extract(spec)
    const files = await readdir(dir)
    const masters = files.filter((name) => /^base-master(?:_\d+)?\.apk$/.test(name))
    assert.equal(masters.length, 1)
    for (const locale of spec[3])
      assert(files.some((name) => name.split(/[_\.]/)[0] === 'base-' + locale.split('-')[0]))
    assert(files.some((name) => /^base-\w+dpi(?:_\d+)?\.apk$/.test(name)))
    const file = join(dir, masters[0])
    const { stdout: manifest } = await exec(aapt, ['dump', 'badging', file])
    assert(manifest.includes("package: name='io.github.jnathan34.folio'"))
    assert(manifest.includes("versionName='" + mobile.version + "'"))
    assert(manifest.includes("application-label:'Notive'"))
    assert(manifest.includes("targetSdkVersion:'37'"))
    assert(manifest.includes("launchable-activity: name='io.github.jnathan34.folio.MainActivity'"))
    const min = Number(manifest.match(/minSdkVersion:'(\d+)'/)?.[1])
    assert(min >= 26 && min <= spec[0])
    assert(!manifest.includes('application-debuggable'))
    assert(!manifest.includes('REQUEST_INSTALL_PACKAGES'))
    const build = (
      await readFile(new URL('../../packages/core/build-number.txt', import.meta.url), 'utf8')
    ).trim()
    assert(manifest.includes("versionCode='" + build + "'"))
    const { stdout: xml } = await exec(aapt, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', file])
    assert.match(xml, /android:allowBackup\([^)]+\)=false/)
    assert.match(xml, /android:usesCleartextTraffic\([^)]+\)=false/)
    assert.deepEqual(await assets(file, 'assets/'), expected)
    console.log(
      'API ' +
        spec[0] +
        ' · ' +
        spec[2][0] +
        ' · ' +
        spec[1] +
        ' dpi · ' +
        files.length +
        ' splits · ' +
        expected.size +
        ' asset digests match',
    )
  }
  await assert.rejects(extract([25, ...cases[0].slice(1)]), (e) =>
    /SDK version \(25\) of the device is not supported/.test(e.stdout + e.stderr),
  )
  console.log('Unsupported API 25 refused. No device or signing credentials used.')
} finally {
  await rm(scratch, { force: true, recursive: true, maxRetries: 4 })
}
