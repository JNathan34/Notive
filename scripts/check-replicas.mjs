// Run after a production build. All state, including the server, two browser
// profiles and their offline caches, belongs to this one disposable drill.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, expect as baseExpect } from '@playwright/test'
import { readZip } from '../packages/storage/archive.ts'
import { button, dialog, editor, note } from '../tests/e2e/steps.ts'
import { checkMigration } from './check-migration.mjs'

const expect = baseExpect.configure({ timeout: 20000 })
const root = resolve(import.meta.dirname, '..')
const host = '127.0.0.1'
const socket = createServer()
socket.listen(0, host)
await once(socket, 'listening')
const { port } = socket.address()
await new Promise((done) => socket.close(done))
const origin = 'http://' + host + ':' + port
const dir = await realpath(await mkdtemp(join(tmpdir(), 'notive-replicas-')))
const storage = join(dir, 'service')
const setup = randomUUID()
const password = randomUUID() + randomUUID()
const clients = new Map()
const original = 'Log 🌿'
const left = original + ' — Éire'
const right = original + ' — 東京'
const title = 'Survey'
const path = title + '.md'
const pids = new Set()
const acceptedParts = []
let child,
  phase = 'server startup'

async function start() {
  const app = spawn(
    process.execPath,
    ['--import', './tests/manual/observe-parts.mjs', 'apps/server/main.ts'],
    {
      windowsHide: true,
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore', 'ipc'],
      env: {
        SystemRoot: process.env.SystemRoot,
        HOST: host,
        PORT: String(port),
        PUBLIC_ORIGIN: origin,
        DATA_DIR: storage,
        SETUP_KEY: setup,
        BACKUP_INTERVAL_HOURS: '0',
      },
    },
  )
  app.on('message', (message) => acceptedParts.push(message))
  child = app
  await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(Error('Startup timeout')), 30000)
    const fail = () => {
      clearTimeout(timer)
      reject(Error('Startup failed'))
    }
    app.once('error', fail)
    app.once('exit', fail)
    app.stdout.once('data', (buf) => {
      clearTimeout(timer)
      if (!buf.toString().includes('Notive listening on port ' + port + '.')) return fail()
      app.off('exit', fail)
      accept()
    })
  })
  pids.add(app.pid)
  const ready = await fetch(origin + '/readyz', {
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  })
  assert.equal(ready.status, 200)
}

async function stop() {
  const app = child
  if (!app || app.exitCode !== null || app.signalCode !== null) return
  const closed = once(app, 'exit')
  // Intentionally interrupt only the exact child process we just created.
  app.kill('SIGKILL')
  await closed
  child = undefined
}

async function open(id, offline) {
  const ctx = await chromium.launchPersistentContext(join(dir, id), {
    headless: true,
    viewport: { width: 1366, height: 850 },
    acceptDownloads: true,
    args: ['--disable-background-networking', '--no-default-browser-check'],
  })
  clients.set(id, ctx)
  ctx.setDefaultTimeout(20000)
  if (offline) await ctx.setOffline(true)
  const page = ctx.pages()[0]
  await page.goto(origin + '/app/')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  assert.equal(await page.evaluate(() => navigator.onLine), !offline)
  return page
}
async function closeAll() {
  await Promise.all([...clients.values()].map((context) => context.close()))
  clients.clear()
}
async function connect(page, first) {
  await button(page, 'Self-hosted server').click()
  await button(dialog(page), 'Connect').click()
  if (first) await dialog(page).getByLabel('Setup key').fill(setup)
  await dialog(page).getByLabel('Username').fill('owner')
  await dialog(page).getByLabel('Password').fill(password)
  await button(dialog(page), first ? 'Create administrator' : 'Sign in').click()
  if (first) {
    await dialog(page).getByLabel('New vault name').fill('Fieldwork')
    await button(dialog(page), 'Create vault').click()
  } else await button(dialog(page), 'Fieldwork').click()
}
async function select(page) {
  await button(page.locator('.treeScroll'), title).click()
  await button(page, 'Edit').click()
  await expect(editor(page)).toBeVisible()
}
async function pending(page, count) {
  await expect(page.locator('main')).toContainText(count + ' pending operation')
}
async function write(page, changed) {
  await select(page)
  await expect(editor(page)).toContainText(original)
  await editor(page).focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText(changed.slice(original.length))
  await page.keyboard.press('Control+s')
  await expect(editor(page)).toContainText(changed)
  await button(page, 'Sync activity').click()
  await pending(page, 1)
}
async function inspect(page, changed) {
  await select(page)
  await expect(editor(page)).toContainText(changed)
  await button(page, 'Sync activity').click()
  await pending(page, 1)
}
async function exported(page) {
  const event = page.waitForEvent('download')
  await button(page.locator('footer'), 'Export vault').click()
  const bytes = await readFile(await (await event).path())
  const archive = await readZip(new Blob([bytes]))
  assert.equal(archive.verified, true)
  const matches = archive.items.filter((x) => x.file.path === path)
  assert.equal(matches.length, 1)
  return matches[0].file.text
}
try {
  await start()
  phase = 'initial owner and note'
  let a = await open('A', false)
  await connect(a, true)
  await note(a, title, original)
  await button(a, 'Sync activity').click()
  await pending(a, 0)
  const vaults = await readdir(join(storage, 'vaults'), { withFileTypes: true })
  const owners = vaults.filter((v) => v.isDirectory() && /^[a-f0-9-]{36}$/i.test(v.name))
  assert.equal(owners.length, 1)
  const onDisk = () => readFile(join(storage, 'vaults', owners[0].name, path), 'utf8')
  await expect.poll(onDisk).toBe(original)
  phase = 'independent second sign-in'
  let b = await open('B', false)
  await connect(b, false)
  await select(b)
  await expect(editor(b)).toContainText(original)
  console.log('Verified one real server file and two independent browser replicas.')

  phase = 'offline writes with server stopped'
  await Promise.all([...clients.values()].map((context) => context.setOffline(true)))
  await stop()
  await write(a, left)
  await write(b, right)
  await closeAll()
  phase = 'cold start with no server'
  a = await open('A', true)
  b = await open('B', true)
  await inspect(a, left)
  await inspect(b, right)
  assert.equal(await exported(a), left)
  assert.equal(await exported(b), right)
  assert.equal(await onDisk(), original)
  console.log(
    'Both offline edits survived complete browser restarts. Two ZIPs retained different exact bytes.',
  )

  phase = 'restart and first publication'
  await start()
  await a.context().setOffline(false)
  await pending(a, 0)
  await expect.poll(onDisk).toBe(left)
  phase = 'second publication and conflict review'
  await b.context().setOffline(false)
  await button(b, path).click()
  await dialog(b)
    .getByRole('button', { name: /^keep both$/i })
    .click()
  const merged = await dialog(b).getByLabel('Merged Markdown').inputValue()
  assert.deepEqual(merged.split('\n').sort(), [left, right].sort())
  await expect(dialog(b)).toContainText('Saved as a draft')
  assert.equal(await onDisk(), left)
  await closeAll()
  await stop()

  phase = 'conflict draft after a second server interruption'
  await start()
  assert.equal(pids.size, 3)
  b = await open('B', false)
  await button(b, 'Sync activity').click()
  await button(b, path).click()
  await button(dialog(b), 'Load earlier merge draft').click()
  await expect(dialog(b).getByLabel('Merged Markdown')).toHaveValue(merged)
  await button(dialog(b), 'Save merge').click()
  await pending(b, 0)
  await expect.poll(onDisk).toBe(merged)
  phase = 'independent convergence and export'
  a = await open('A', false)
  await button(a, 'Sync activity').click()
  await button(a, 'Sync now').click()
  await pending(a, 0)
  await select(a)
  await expect(editor(a)).toContainText(left)
  await expect(editor(a)).toContainText(right)
  assert.equal(await exported(a), merged)
  assert.equal(await exported(b), merged)
  assert.equal(await onDisk(), merged)
  console.log(
    'Two real server restarts, conflict draft recovery, deliberate merge and independent exports passed.',
  )
  await checkMigration({
    page: a,
    acceptedParts,
    storage,
    origin,
    peer: () => open('B', false),
    phase: (step) => {
      phase = step
    },
    restart: async () => {
      await closeAll()
      await stop()
      const review = await open('A', true)
      await start()
      assert.equal(pids.size, 4)
      return review
    },
  })
  assert.equal(await onDisk(), merged)
} catch (error) {
  // A failed locator may include credentials. Print only the phase and code location.
  const line = error.stack?.match(/check-(?:replicas|migration)\.mjs:\d+:\d+/)?.[0] ?? 'unknown'
  console.error('Replica check failed during ' + phase + ' (' + error.name + ', ' + line + ').')
  process.exitCode = 1
} finally {
  await closeAll()
  await stop()
  await rm(dir, { force: true, recursive: true, maxRetries: 4 })
}
