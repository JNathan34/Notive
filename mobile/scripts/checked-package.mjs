// Run the packaged web files and the actual Java export stager together on a desktop.
// The Android picker, WebView, OS credentials and Capacitor remain outside this test.
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import assert from 'node:assert/strict'

export async function openPackage(apk, stage) {
  const file = resolve(apk)
  assert(file.endsWith('.apk') && (await stat(file)).size < 96 * 1024 * 1024)
  const workspace = await mkdtemp(join(tmpdir(), 'notive-apk-'))
  const root = join(workspace, 'www')
  const close = () => rm(workspace, { recursive: true, force: true })
  try {
    const zip = new ZipReader(new Uint8ArrayReader(await readFile(file)))
    try {
      const entries = await zip.getEntries()
      let count = 0
      for (const item of await readdir(stage, { recursive: true, withFileTypes: true })) {
        if (item.isDirectory()) continue
        assert(item.isFile())
        // Paths and expected sizes come only from the local build. Do not extract arbitrary entries.
        const local = join(item.parentPath, item.name)
        const key = relative(stage, local).replaceAll('\\', '/')
        assert.match(key, /^(?:(?:assets|brand)\/)?[a-zA-Z0-9_][\w.-]*$/)
        const matching = entries.filter((e) => !e.directory && e.filename === 'assets/public/' + key)
        assert.equal(matching.length, 1, key)
        const expected = await readFile(local)
        assert.equal(matching[0].uncompressedSize, expected.length, key)
        const bytes = Buffer.from(
          await matching[0].getData(new Uint8ArrayWriter(), { checkSignature: true }),
        )
        assert(bytes.equals(expected), 'APK differs from staged build at ' + key)
        const dest = join(root, key)
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, bytes, { flag: 'wx' })
        count++
      }
      assert(count > 0)
      console.log(count + ' APK web files matched the fresh mobile build. Running the packaged files.')
    } finally {
      await zip.close()
    }
    const src = resolve(import.meta.dirname, '../android/app/src/main/java/io/github/jnathan34/folio')
    const run = (bin, args, input) =>
      execFileSync(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', bin) : bin, args, {
        cwd: workspace,
        input,
        timeout: 45000,
        windowsHide: true,
      })
    run('javac', [
      '-proc:none',
      '-encoding',
      'UTF-8',
      '-d',
      workspace,
      join(src, 'ShellRules.java'),
      join(src, 'StagedExport.java'),
      join(import.meta.dirname, 'ExportProbe.java'),
    ])
    return {
      root,
      close,
      async publish({ name, expected, bytes, chunks }) {
        assert(chunks.length >= 3)
        const lines = [Buffer.from(name).toString('base64'), String(expected), ...chunks]
        run(
          'java',
          ['-cp', workspace, 'io.github.jnathan34.folio.ExportProbe', workspace],
          lines.join('\n') + '\n',
        )
        const saved = await readFile(join(workspace, 'delivered.zip'))
        assert(saved.equals(bytes), 'JVM output differed from web input')
        console.log(
          'Java rejected an interrupted write and changed readback. Verified',
          chunks.length,
          'original chunks in a separate ZIP.',
        )
        return saved
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}
