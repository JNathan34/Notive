// Start both forms of a trusted private build. Extraction has a fresh root, no shared data.
import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js'
import { mkdtemp, realpath, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const home = resolve(import.meta.dirname, '..')
const version = JSON.parse(await readFile(join(home, 'package.json'), 'utf8')).version
const output = resolve(process.argv[2] || join(home, '.private-build', 'Portable'))
const name = 'Notive-' + version
const script = join(output, name + '.mjs')
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')
async function check(folder: string) {
  const sums = await readFile(join(folder, 'SHA256SUMS'), 'utf8')
  const seen = new Set<string>()
  for (const row of sums.trimEnd().split('\n')) {
    const [, digest, file] = row.match(/^([a-f0-9]{64})  ([\w./-]+)$/) ?? []
    assert.ok(file && !seen.has(file) && file.split('/').every((s) => s && !s.startsWith('.')))
    assert.equal(hash(await readFile(join(folder, file))), digest, file)
    seen.add(file)
  }
  return seen
}
const inventory = await check(output)
assert.deepEqual(inventory, new Set([name + '.mjs', name + '-local.zip', 'START-HERE.txt']))
const zip = await readFile(join(output, name + '-local.zip'))
const root = await realpath(await mkdtemp(join(tmpdir(), 'notive-portable-')))
async function extract() {
  const reader = new ZipReader(new Uint8ArrayReader(zip), { useWebWorkers: false })
  const files = new Set<string>()
  try {
    for (const entry of await reader.getEntries()) {
      const key = entry.filename
      assert.match(
        key,
        /^(?:apps\/(?:web|site)\/dist\/[\w./-]+|scripts\/(?:serve|local-http)\.mjs|START-HERE\.txt|THIRD-PARTY-NOTICES\.txt|SHA256SUMS)$/,
      )
      assert.ok(
        !files.has(key) &&
          key.split('/').every((s) => s && !s.startsWith('.')) &&
          !entry.directory &&
          !entry.encrypted,
      )
      const target = join(root, key)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, await entry.getData(new Uint8ArrayWriter(), { checkSignature: true }), {
        flag: 'wx',
      })
      files.add(key)
    }
  } finally {
    await reader.close()
  }
  files.delete('SHA256SUMS')
  assert.deepEqual(await check(root), files)
}
async function run(file: string, embedded: boolean) {
  const portCheck = createServer().listen(0, '127.0.0.1')
  await once(portCheck, 'listening')
  const address = portCheck.address()
  assert.ok(address && typeof address === 'object')
  const port = address.port
  const base = 'http://127.0.0.1:' + port
  portCheck.close()
  await once(portCheck, 'close')
  const child = spawn(process.execPath, [file], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, FOLIO_PREVIEW_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const done = once(child, 'exit')
  try {
    const ready = new Promise<void>((yes, no) => {
      child.on('error', no)
      child.on('exit', () => no(Error('Launcher closed early')))
      let all = ''
      child.stdout.on('data', (d) => {
        all += d
        if (all.includes('Open ' + base)) yes()
      })
      AbortSignal.timeout(15000).addEventListener('abort', () => no(Error('Launcher timeout')), {
        once: true,
      })
    })
    await ready
    async function result(path: string, expected = 200, init?: RequestInit) {
      const res = await fetch(base + path, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
      assert.equal(res.status, expected, path)
      assert.match(res.headers.get('content-security-policy') || '', /frame-ancestors 'none'/)
      return Buffer.from(await res.arrayBuffer())
    }
    for (const [path, local] of [
      ['/', 'web/dist/index.html'],
      ['/app/', 'web/dist/index.html'],
      ['/sw.js', 'web/dist/sw.js'],
      ['/welcome/', 'site/dist/index.html'],
      ['/welcome/help/', 'site/dist/help/index.html'],
      ['/welcome/media/Field-atlas.zip', 'site/dist/media/Field-atlas.zip'],
      ['/notices.txt', 'web/dist/notices.txt'],
    ])
      assert.ok((await result(path)).equals(await readFile(join(root, 'apps', local))), path)
    for (const path of ['/Notive-local.zip', '/folio-local.zip']) {
      if (embedded) assert.ok((await result(path)).equals(zip))
      else await result(path, 404)
    }
    for (const path of ['/api/v1/setup', '/.env', '/scripts/serve.mjs', '/welcome/%2e%2e/package.json'])
      await result(path, 404)
    await result('/app/', 405, { method: 'POST' })
    await result('/welcome/media/Field-atlas.zip', 403, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
    const denied = await new Promise<number | undefined>((yes, no) => {
      get(base, { headers: { Host: 'example.invalid:' + port } }, (res) => {
        res.resume()
        yes(res.statusCode)
      }).on('error', no)
    })
    assert.equal(denied, 403)
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      await page.goto(base + '/app/')
      await expect(page.getByText('Ready offline', { exact: true })).toBeVisible({ timeout: 20000 })
      await page.context().setOffline(true)
      await page.reload()
      await expect(
        page.getByRole('button', { name: 'Create a local vault', exact: true }),
      ).toBeVisible()
    } finally {
      await browser.close()
    }
  } finally {
    child.kill()
    await done
  }
}
try {
  const verification = execFileSync(process.execPath, [script, '--verify'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
  })
  assert.ok(verification.includes(hash(zip)) && verification.includes('No server started.'))
  await extract()
  await run(script, true)
  await run(join(root, 'scripts', 'serve.mjs'), false)
  console.log(
    'Portable SHA-256, ZIP inventory, both servers, origin checks, guide, sample vault and offline Chromium reload passed.',
  )
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
