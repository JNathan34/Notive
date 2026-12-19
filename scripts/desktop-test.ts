// Run the installed executable in a disposable WebView2 profile, with external
// requests sent to a closed loopback port. The regular app never enables CDP.
import { strict as assert } from 'node:assert'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, expect, type Browser, type Page } from '@playwright/test'
import { readZip } from '../packages/storage/archive.ts'
import type { Invoke } from '../packages/providers/native.ts'
import { button, dialog, editor, fits, note } from '../tests/e2e/steps.ts'
import { checkPairing } from './desktop-pair.ts'

assert.equal(process.platform, 'win32', 'Run after installing the Windows review build.')
const program = join(process.env.LOCALAPPDATA!, 'Notive', 'Notive.exe')
const uiScript = fileURLToPath(new URL('./desktop-ui.ps1', import.meta.url))
const powershell = 'pwsh.exe'
const parent = await realpath(tmpdir())
const scratch = await mkdtemp(join(parent, 'notive-review-'))
const folder = join(scratch, 'Field notes 旅')
const different = join(scratch, 'Wrong folder')
const origin = 'https://review-' + randomUUID() + '.invalid'
const fixture = '\ufeff---\r\nunknown: [sea, land]\r\n---\r\n# Field log\r\n'
const newText = 'Buoy 15 · Old Harbour'
const title = 'Café 旅'
const pasted = 'Pier 旅 · 15'
const archive = join(scratch, 'Vault.zip')
const timeout = 20_000
type Action = (action: 'choose' | 'close' | 'resize', location?: string) => Promise<void>

async function run(
  work: (page: Page, action: Action, pid: number) => Promise<void>,
  tls?: string,
  caption = false,
) {
  const profile = join(scratch, caption ? 'appearance' : tls ? 'pairing' : 'profile')
  const marker = join(profile, 'EBWebView', 'DevToolsActivePort')
  await rm(marker, { force: true })
  const child = spawn(program, [], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--remote-debugging-port=0 --disable-background-networking --proxy-server=http://127.0.0.1:1 --disable-sync --no-first-run' +
        (tls ? ' ' + tls : ''),
    },
  })
  let handle: string | undefined
  const action: Action = async (method, location) => {
    assert.ok(child.pid)
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      uiScript,
      '-AppPid',
      String(child.pid),
      '-Action',
      method,
    ]
    if (location) args.push('-Folder', location)
    if (handle) args.push('-WindowHandle', handle)
    const { stdout } = await promisify(execFile)(powershell, args, {
      windowsHide: true,
      timeout: 30_000,
    })
    if (method === 'resize') handle = stdout.trim()
  }
  let browser: Browser | undefined
  let completed = false
  try {
    const start = Date.now()
    let port: number | undefined
    while (Date.now() - start < timeout) {
      assert.equal(child.exitCode, null, 'The installed app exited before the window opened.')
      const file = await readFile(marker, 'utf8').catch(() => '')
      if (/^\d+\r?\n\/devtools\/browser\//.test(file)) {
        port = Number(file.split('\n')[0])
        break
      }
      await wait(120)
    }
    assert.ok(port && port > 0 && port < 65536, 'The isolated WebView2 did not start.')
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { isLocal: true, timeout })
    const context = browser.contexts()[0]
    const page = context.pages()[0] ?? (await context.waitForEvent('page', { timeout }))
    page.setDefaultTimeout(timeout)
    await page.waitForURL('https://tauri.localhost/', { timeout })
    if (!tls) {
      await context.setOffline(true)
      assert.equal(await page.evaluate(() => navigator.onLine), false)
    }
    assert.ok(child.pid)
    await work(page, action, child.pid)
    completed = true
  } finally {
    if (child.exitCode === null) {
      try {
        await action('close')
      } catch (error) {
        child.kill()
        if (completed) throw error
      }
    }
    await browser?.close()
  }
}

async function checkInstalledUpdater(page: Page) {
  const info = await page.evaluate(async () => {
    type Call = (
      name: string,
      payload?: Uint8Array,
      options?: { headers: Record<string, string> },
    ) => Promise<unknown>
    const invoke = (window as typeof window & { __TAURI__: { core: { invoke: Call } } }).__TAURI__.core
      .invoke
    const result = await invoke('update_info')
    const refused = await invoke('install_update', new Uint8Array([77, 90, 0]), {
      headers: {
        'X-Notive-Record': '01',
        'X-Notive-Signature': '0'.repeat(768),
      },
    }).then(
      () => false,
      (e) => String(e).includes('not a verified'),
    )
    return { result, refused }
  })
  const build = Number(
    await readFile(new URL('../packages/core/build-number.txt', import.meta.url), 'utf8'),
  )
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(info, { result: { target: 'windows-x64', version, build }, refused: true })
  await button(page, 'Updates').click()
  await expect(dialog(page)).toContainText('Windows x64')
  await expect(dialog(page)).toContainText(version + ' · build ' + build)
  await expect(button(dialog(page), 'Open offline update')).toBeVisible()
  await expect(dialog(page).getByRole('alert')).toContainText('Could not check for updates')
  await button(dialog(page), 'Close').click()
  await expect(dialog(page)).toHaveCount(0)
  console.log(
    'PASS  Installed x64 update identity, offline controls and refusal of unsigned binary IPC',
  )
}

async function checkFrame() {
  await run(
    async (page, _action, pid) => {
      const inspect = async (mode: string) => {
        await wait(340)
        const file = fileURLToPath(new URL('./desktop-frame.ps1', import.meta.url))
        const { stdout } = await promisify(execFile)(
          powershell,
          [
            '-NoProfile',
            '-NonInteractive',
            '-File',
            file,
            '-AppPid',
            String(pid),
            '-Mode',
            mode,
            '-Scratch',
            scratch,
          ],
          { windowsHide: true, timeout: 30000 },
        )
        console.log(stdout.trim())
      }
      const theme = async (mode: 'light' | 'dark') => {
        if ((await page.locator('html').getAttribute('data-theme')) !== mode)
          await button(page, 'Use ' + mode + ' mode').click()
        await expect(page.locator('html')).toHaveAttribute('data-theme', mode)
      }
      await expect(button(page, 'Create a local vault')).toBeVisible({ timeout })
      await page.emulateMedia({ forcedColors: 'none' })
      await theme('light')
      await checkInstalledUpdater(page)
      await inspect('Light')
      await theme('dark')
      await inspect('Dark')
      await page.evaluate(() => {
        document.documentElement.dataset.contrast = 'true'
      })
      await inspect('Contrast')
      await page.emulateMedia({ forcedColors: 'active' })
      await inspect('System')
      await page.emulateMedia({ forcedColors: 'none' })
      await page.evaluate(() => {
        document.documentElement.dataset.contrast = 'false'
      })
      await button(page, 'Create a local vault').click()
      await page.getByLabel('Vault name').fill('Window sample')
      await button(dialog(page), 'Create vault').click()
      await expect(page.locator('.prose')).toContainText('Window sample')
      await inspect('Editor')
      await button(page.locator('.rail'), 'Settings').click()
      await button(page, 'Check for updates').click()
      await expect(dialog(page)).toContainText('Windows x64')
      await button(dialog(page), 'Close').click()
      await button(page, 'Light').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content', '#f8f8ff')
      await inspect('EditorLight')
      await button(page, 'Dark').click()
      await button(page.locator('.rail'), 'Files').click()
      await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content', '#18162a')
      await inspect('Controls')
      await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(700)
      await fits(page)
    },
    undefined,
    true,
  )
  console.log('PASS  Native Windows caption colours, hit areas and window controls')
}

async function addVault(page: Page) {
  await button(page, 'Vaults').click()
  await button(dialog(page), 'Add or import a vault').click()
}

async function checkJunction() {
  const selection = join(scratch, 'Linked directory')
  const alias = join(selection, 'Other')
  await mkdir(selection)
  await writeFile(join(selection, 'Fixture.md'), fixture)
  await symlink(different, alias, 'junction')
  try {
    await run(async (page, action) => {
      const pick = page.evaluate(async () => {
        const { invoke } = (window as typeof window & { __TAURI__: { core: { invoke: Invoke } } })
          .__TAURI__.core
        return invoke<{ id: string }>('pick_folder', { requested: null })
      })
      await action('choose', selection)
      const root = (await pick).id
      const blocked = await page.evaluate(
        async ({ root, hash }) => {
          const { invoke } = (window as typeof window & { __TAURI__: { core: { invoke: Invoke } } })
            .__TAURI__.core
          const denied = async (command: string, args = {}) =>
            invoke(command, { root, ...args }).then(
              () => false,
              () => true,
            )
          await invoke('check_folder', { root })
          await invoke('read_entry', { root, path: 'Fixture.md', hash })
          const results = [
            await denied('scan_folder'),
            await denied('read_entry', { path: 'Other/Fixture.md', hash }),
            await denied('read_entry', { path: '../Wrong folder/Fixture.md', hash }),
            await denied('make_folder', { path: 'Other/Unavailable' }),
          ]
          await invoke('forget_folder', { root })
          results.push(await denied('check_folder'))
          return results
        },
        { root, hash: createHash('sha256').update(fixture).digest('hex') },
      )
      assert.deepEqual(blocked, [true, true, true, true, true])
      assert.deepEqual(await readdir(different), ['Fixture.md'])
      assert.equal(await readFile(join(different, 'Fixture.md'), 'utf8'), fixture)
    })
  } finally {
    await unlink(alias)
  }
  console.log('PASS  Windows junction and traversal refused, released folder access rejected')
}

async function keyboard(page: Page) {
  const picker = button(page, 'Vaults')
  await picker.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Tab')
  assert.ok(await dialog(page).evaluate((element) => element.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(picker).toBeFocused()
  await editor(page).click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  // A developer's real clipboard may contain private data. Only disposable
  // hosted runners exercise the OS clipboard. Local checks cover editor paste.
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted') {
    await page.keyboard.insertText(pasted)
    await page.keyboard.press('Shift+Home')
    await page.keyboard.press('Control+x')
    await expect(editor(page)).not.toContainText(pasted)
    await page.keyboard.press('Control+v')
    console.log('Exercised the hosted runner clipboard')
  } else {
    await editor(page).evaluate((element, value) => {
      const data = new DataTransfer()
      data.setData('text/plain', value)
      element.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: data,
          cancelable: true,
          bubbles: true,
        }),
      )
    }, pasted)
    console.log('Exercised editor paste with a synthetic clipboard event')
  }
  await expect(editor(page)).toContainText(pasted)
  await page.keyboard.press('Control+s')
  await expect(page.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
}

async function checkExport(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(page.locator('footer'), 'Export vault').click(),
  ])
  await download.saveAs(archive)
  const copy = await readZip(new Blob([new Uint8Array(await readFile(archive))]))
  assert.ok(copy.verified)
  const current = copy.items.find((item) => item.file.path === title + '.md')
  assert.ok(current && current.file.text?.includes(newText))
  assert.ok(current.file.text?.includes(pasted))
  const attachment = copy.items.find((item) => item.file.path === 'Attachments/Reading.txt')
  assert.equal(await attachment?.data?.text(), 'Sample\r\n')
  return current.file.text
}

try {
  await checkFrame()
  await checkPairing(scratch, run)
  for (const location of [folder, different]) {
    await mkdir(location)
    await writeFile(join(location, 'Fixture.md'), fixture)
  }
  let original: string | undefined
  await run(async (page, action) => {
    await expect(button(page, 'Create a local vault')).toBeVisible({ timeout })
    await expect.poll(() => page.evaluate(() => localStorage.getItem('folio:last'))).toBe('""')
    await expect(page.locator('.savedVaults button')).toHaveCount(0)
    const protectedSession = await page.evaluate(
      async ({ origin, token }) => {
        const { invoke } = (window as typeof window & { __TAURI__: { core: { invoke: Invoke } } })
          .__TAURI__.core
        await invoke('set_session', { origin, token })
        try {
          return (
            (await invoke('get_session', { origin })) === token &&
            (await invoke('get_session', { origin: origin + ':8443' })) === null
          )
        } finally {
          await invoke('set_session', { origin, token: null })
        }
      },
      { origin, token: randomBytes(32).toString('base64url') },
    )
    assert.ok(protectedSession, 'The protected session could not be isolated.')
    console.log('Verified isolated session on the Windows host')
    await button(page, 'Create a local vault').click()
    await page.getByLabel('Vault name').fill('Coastal notebook')
    await button(dialog(page), 'Create vault').click()
    await expect(page.locator('.prose')).toContainText('Coastal notebook')
    await note(page, title, newText)
    await keyboard(page)
    await page.locator('input[type=file][aria-label="Attachments"]').setInputFiles({
      name: 'Reading.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Sample\r\n'),
    })
    await expect(editor(page)).toContainText('Reading.txt')
    await page.keyboard.press('Control+s')
    await button(page, 'Read').click()
    await expect(page.locator('.prose')).toContainText(newText)
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: 850,
      height: 600,
      deviceScaleFactor: 1.5,
      mobile: false,
    })
    assert.equal(await page.evaluate(() => devicePixelRatio), 1.5)
    await fits(page)
    await session.send('Emulation.clearDeviceMetricsOverride')
    await session.detach()
    await fits(page)
    original = await checkExport(page)
    console.log('Checked exported ZIP on disk')
    await action('resize')
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(1000)
    await fits(page)
    await expect(page.locator('.prose')).toContainText(newText)
  })
  console.log(
    'PASS  Windows launch, credential isolation, offline editing, keyboard save, attachment, ZIP and resize',
  )
  await run(async (page, action) => {
    await expect(page.locator('.prose')).toContainText(newText, { timeout })
    await addVault(page)
    await button(page, 'Import an existing vault').click()
    await page.locator('input[accept=".zip"]').setInputFiles(archive)
    await expect(dialog(page)).toContainText('Backup verified')
    await button(dialog(page), 'Import as new vault').click()
    assert.equal(await checkExport(page), original)
    await addVault(page)
    await button(page, 'Create a local vault').click()
    await button(page, 'Use a folder on this device').click()
    await action('choose', folder)
    await button(page, 'Open and sync this folder').click()
    await expect(page.getByText('Fixture', { exact: true }).first()).toBeVisible({ timeout })
    await note(page, title, newText)
    await button(page, 'Sync activity').click()
    const approve = button(page, 'Approve reviewed change')
    await expect
      .poll(
        async () =>
          (await approve.isVisible()) ||
          (await readFile(join(folder, title + '.md'), 'utf8').catch(() => null)) === newText,
        { timeout },
      )
      .toBe(true)
    if (await approve.isVisible()) await approve.click()
    await expect(page.locator('main')).toContainText('0 pending operations', { timeout })
    assert.equal(await readFile(join(folder, title + '.md'), 'utf8'), newText)
  })
  console.log(
    'PASS  Cold offline reopen, verified ZIP recovery, native folder dialog and Unicode write',
  )
  await run(async (page, action) => {
    await button(page, 'Sync activity').click()
    const grant = button(page, 'Grant folder access')
    await grant.click()
    await action('choose', different)
    await expect(page.getByText(/That is a different folder/).first()).toBeVisible()
    await grant.click()
    await action('choose', folder)
    await expect(page.locator('main')).toContainText('Connected', { timeout })
    await page
      .locator('.leaf[title="' + title + '.md"]')
      .first()
      .click()
    await button(page, 'Source').click()
    await expect(editor(page)).toContainText(newText)
    await editor(page).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText(' · checked')
    await page.keyboard.press('Control+s')
    await button(page, 'Sync activity').click()
    const approve = button(page, 'Approve reviewed change')
    await expect(approve).toBeVisible({ timeout })
    assert.equal(await readFile(join(folder, title + '.md'), 'utf8'), newText)
    await approve.click()
    await expect(page.locator('main')).toContainText('0 pending operations', { timeout })
    assert.equal(await readFile(join(folder, title + '.md'), 'utf8'), newText + ' · checked')
    const recovery = join(folder, '.vault', 'recovery')
    const keys = await readdir(recovery)
    assert.equal(keys.length, 1)
    assert.equal(await readFile(join(recovery, keys[0], title + '.md'), 'utf8'), newText)
    assert.equal(await readFile(join(folder, 'Fixture.md'), 'utf8'), fixture)
    assert.deepEqual(await readdir(different), ['Fixture.md'])
    assert.equal(await readFile(join(different, 'Fixture.md'), 'utf8'), fixture)
  })
  console.log(
    'PASS  Rejected wrong directory, restored access, reviewed replacement, verified recovery and preserved BOM/CRLF',
  )
  await checkJunction()
} finally {
  const actual = await realpath(scratch)
  assert.equal(actual, scratch)
  assert.equal(dirname(actual), parent)
  assert.ok(basename(actual).startsWith('notive-review-'))
  await rm(actual, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
}
