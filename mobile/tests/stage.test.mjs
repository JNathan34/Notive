import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import test from 'node:test'

test('Android packaging appends installed licences and excludes unrelated web files', async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), 'notive-stage-'))
  t.after(async () => {
    assert.equal(dirname(root), resolve(tmpdir()))
    assert.match(basename(root), /^notive-stage-[a-zA-Z0-9]+$/)
    await rm(root, { recursive: true, force: true })
  })
  const original = resolve(import.meta.dirname, '..')
  const mobile = resolve(root, 'mobile')
  const web = resolve(root, 'apps/web/dist')
  const stage = resolve(mobile, 'dist')
  const copy = async (file) => {
    const to = resolve(mobile, file)
    await mkdir(dirname(to), { recursive: true })
    await copyFile(resolve(original, file), to)
  }
  for (const file of [
    'package.json',
    'scripts/android-notices.mjs',
    'scripts/stage.mjs',
    'shell/native-shell.js',
    'shell/upgrade.html',
  ])
    await copy(file)
  for (const pkg of ['core', 'android']) {
    for (const file of ['package.json', 'LICENSE'])
      await copy('node_modules/@capacitor/' + pkg + '/' + file)
  }
  await mkdir(resolve(web, 'assets'), { recursive: true })
  await writeFile(
    resolve(web, 'index.html'),
    '<head><script type="module" src="/assets/main.js"></script></head><div id="root"></div>',
  )
  await writeFile(resolve(web, 'assets/main.js'), 'window.NotiveMobile')
  for (const file of ['account.txt', 'press.png', 'other.html', 'sw.js', 'assets/main.js.map'])
    await writeFile(resolve(web, file), 'unrelated')
  const run = () =>
    execFileSync(process.execPath, [resolve(mobile, 'scripts/stage.mjs')], {
      cwd: mobile,
      stdio: 'pipe',
    })
  assert.throws(run, /Build the web notices\.txt/)
  const webNotices = Buffer.from('Web notices\r\nSample library – Café 早\r\n')
  await writeFile(resolve(web, 'notices.txt'), webNotices)
  run()
  const notices = await readFile(resolve(stage, 'notices.txt'))
  assert(notices.subarray(0, webNotices.length).equals(webNotices))
  for (const name of ['@capacitor/core', '@capacitor/android']) {
    const pkg = resolve(mobile, 'node_modules', name)
    const { version, license } = JSON.parse(await readFile(resolve(pkg, 'package.json'), 'utf8'))
    const body = await readFile(resolve(pkg, 'LICENSE'), 'utf8')
    assert(notices.includes(name + ' ' + version + ' (' + license + ')\n\n' + body))
  }
  assert.deepEqual((await readdir(stage)).sort(), [
    'assets',
    'index.html',
    'native-shell.js',
    'notices.txt',
    'upgrade.html',
  ])
  assert.deepEqual(await readdir(resolve(stage, 'assets')), ['main.js'])
  await writeFile(resolve(mobile, 'node_modules/@capacitor/android/LICENSE'), '')
  assert.throws(run, /Check the installed package version and LICENSE/)
})
