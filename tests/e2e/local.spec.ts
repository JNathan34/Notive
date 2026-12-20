import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js'
import { readZip } from '../../packages/storage/archive.ts'
import { testPdf } from '../../packages/testing/pdf.ts'
import { fieldAtlas } from '../../packages/testing/field-atlas.ts'
import { button, createVault, dialog, editor, fits, note, operate } from './steps.ts'

test('a refused storage sign-in explains the next step and leaves the current note alone', async ({
  page,
}) => {
  await createVault(page)
  await note(page, 'Harbour', 'Saved before signing in')
  const grants: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/authorize')) grants.push(request.method())
  })
  for (const [id, name] of [
    ['onedrive', 'OneDrive'],
    ['google', 'Google Drive'],
    ['dropbox', 'Dropbox'],
  ]) {
    await page.goto('/?connection_error=' + id + '&error_description=discard-this-detail')
    const issue = dialog(page)
    await expect(issue).toHaveAccessibleName(name + ' sign-in didn’t finish')
    await expect(issue).toContainText('original account')
    await expect(issue).not.toContainText('discard-this-detail')
    expect(new URL(page.url()).search).toBe('')
    if (id === 'onedrive') {
      await expect(issue).toContainText('Need admin approval')
      await expect(issue).toContainText('IT team')
      for (const width of [320, 390, 740, 1366]) {
        await page.setViewportSize({ width, height: width === 740 ? 360 : 800 })
        await fits(page)
        await expect(button(issue, 'Review sign-in')).toBeVisible()
        expect(await issue.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      }
    } else {
      await expect(issue).not.toContainText('Microsoft')
    }
    await button(issue, 'Review sign-in').click()
    await expect(issue).toHaveAccessibleName(name)
    await expect(button(issue, 'Continue to ' + name)).toBeEnabled()
    if (id === 'onedrive') await expect(issue).toContainText('administrator approval')
    await button(issue, 'Cancel').click()
    await expect(issue).toHaveCount(0)
    await expect(page.locator('main')).toContainText('Saved before signing in')
  }
  await page.goto('/?connection_error=unknown')
  await expect(page.getByRole('alert')).toContainText('Could not complete sign-in')
  await expect(dialog(page)).toHaveCount(0)
  await page.goto('/?connection_error=oidc')
  await expect(page.getByRole('alert')).toContainText('Single sign-on failed')
  await page.goto('/?connection_error=onedrive')
  await button(dialog(page), 'Go back').click()
  await page.reload()
  await expect(page.locator('main')).toContainText('Saved before signing in')
  await expect(dialog(page)).toHaveCount(0)
  expect(grants).toEqual([])
})

test('edit, follow a link, rename, move, restore and navigate through the graph', async ({ page }) => {
  const failures: string[] = []
  page.on('pageerror', (e) => failures.push(e.message))
  await createVault(page)
  await note(page, 'Station', '# Station\n\nGo to [[Weather]] #field')
  await button(page, 'Read').click()
  await button(page.locator('.prose'), 'Weather').click()
  await expect(dialog(page).locator('input[data-focus]')).toHaveValue('Weather')
  await button(dialog(page), 'Create note').click()
  await expect(page.locator('.rightSide details').filter({ hasText: 'Backlinks' })).toContainText(
    'Station',
  )
  await editor(page).click()
  await page.keyboard.insertText('Clouds on the horizon')
  await page.keyboard.press('Control+s')
  await operate(page, 'Rename')
  await dialog(page).locator('input[data-focus]').fill('Rain')
  await button(dialog(page), 'Rename').click()
  await expect(page.locator('.breadcrumb')).toContainText('Rain')
  await button(page, 'New folder').click()
  await dialog(page).locator('input[data-focus]').fill('Research')
  await button(dialog(page), 'Create folder').click()
  await expect(dialog(page)).toHaveCount(0)
  await operate(page, 'Move')
  await dialog(page).getByLabel('Location').selectOption('Research')
  await button(dialog(page), 'Move here').click()
  await expect(page.locator('.breadcrumb')).toContainText('Research')
  await page.reload()
  await expect(editor(page)).toContainText('Clouds on the horizon')
  await button(page, 'Graph').click()
  await page.getByLabel('Highlight nodes').fill('Station')
  await button(page.locator('.graphSearch'), 'Station.md').click()
  await button(page, 'Source').click()
  await expect(editor(page)).toContainText('[[Research/Rain]]')
  await operate(page, 'Move to trash')
  await button(dialog(page), 'Move to trash').click()
  await button(page, 'Trash').click()
  await button(page, 'Restore Station.md').click()
  await button(page, 'Search').click()
  await page.getByLabel('Search notes').fill('tag:field')
  await expect(page.locator('main .hits')).toContainText('Station')
  await fits(page)
  expect(failures).toEqual([])
})

test('cached shell loads without a network and indexes an offline edit', async ({ page, context }) => {
  await createVault(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  try {
    await page.reload()
    await expect(page.locator('.prose')).toContainText('Reading room')
    await note(page, 'Index', 'The juniper path is open')
    await page.reload()
    await button(page, 'Search').click()
    await page.getByLabel('Search notes').fill('"juniper path"')
    await expect(page.locator('main .hits mark').first()).toBeVisible()
    const keys = await page.evaluate(async () => {
      const paths: string[] = []
      for (const name of await caches.keys()) {
        const store = await caches.open(name)
        for (const req of await store.keys()) paths.push(new URL(req.url).pathname)
      }
      return paths
    })
    expect(keys).toContain('/index.html')
    expect(keys.some((path) => /^\/(api|mcp|\.well-known)/.test(path))).toBe(false)
  } finally {
    await context.setOffline(false)
  }
})

test('preserves an Obsidian archive byte for byte, skips plugin code and edits a canvas', async ({
  page,
}) => {
  const fixture = fieldAtlas()
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  for (const [name, content] of Object.entries(fixture))
    await writer.add('Field atlas/' + name, new BlobReader(new Blob([content])))
  const zip = await writer.close()
  await page.goto('/')
  await button(page, 'Import an existing vault').click()
  await page.locator('input[accept=".zip"]').setInputFiles({
    name: 'Field atlas.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(await zip.arrayBuffer()),
  })
  await expect(dialog(page)).toContainText('48 notes · 1 attachment · 1 canvas · 1 skipped')
  await button(dialog(page), 'Import as new vault').click()
  const saving = page.waitForEvent('download')
  await button(page.locator('footer'), 'Export vault').click()
  const download = await saving
  const restored = await readZip(new Blob([new Uint8Array(await readFile(await download.path()))]))
  expect(restored.verified).toBe(true)
  expect(restored.items.some((item) => item.file.path.includes('.obsidian'))).toBe(false)
  for (const [key, value] of Object.entries(fixture)) {
    if (key.startsWith('.obsidian/')) continue
    const item = restored.items.find((b) => b.file.path === key)
    expect(item?.data ? await item.data.text() : item?.file.text).toBe(value)
  }
  await button(page, 'Canvas').click()
  await page.locator('main .menu button').filter({ hasText: 'Overview.canvas' }).click()
  await expect(page.locator('.boardCard')).toHaveCount(2)
  await button(page, 'Text card').click()
  await dialog(page).getByLabel('Card text').fill('A different observation')
  await button(dialog(page), 'Add card').click()
  await button(page, 'Connect cards').click()
  await button(page, 'Check water level').click()
  await expect(page.locator('.boardEdges g')).toHaveCount(2)
  await button(page, 'Undo canvas change').click()
  await expect(page.locator('.boardEdges g')).toHaveCount(1)
  await button(page, 'Redo canvas change').click()
  await expect(page.locator('.boardEdges g')).toHaveCount(2)
  await page.keyboard.press('Control+s')
  await expect(page.getByText('All edits saved on this device.', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.boardCard')).toHaveCount(3)
  await expect(page.locator('.boardEdges g')).toHaveCount(2)
})

test('refuses active HTML, javascript links and unsafe embeds in the viewer', async ({ page }) => {
  await createVault(page)
  await note(
    page,
    'Untrusted',
    '# Safe text\n\n<script>document.title="unexpected"</script>\n\n<img onerror="alert(1)" src=x>\n\n[Open](javascript:alert(1))\n\n![](https://example.invalid/track)',
  )
  await button(page, 'Read').click()
  await expect(page.locator('.prose')).toContainText('Safe text')
  await expect(
    page.locator('.prose script,.prose img,.prose [onerror],.prose [href^="javascript:"]'),
  ).toHaveCount(0)
  await expect(page).not.toHaveTitle('unexpected')
})

test('a device folder continues to sync without a network', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Requires the Chromium File System Access API.')
  await page.goto('/')
  await page.evaluate(async () => {
    // Only substitute the OS picker. Reads and writes use Chromium’s real origin-private filesystem.
    const folder = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('Test folder', { create: true })
    const writer = await (
      await folder.getFileHandle('Field report.md', { create: true })
    ).createWritable()
    await writer.write('A report from disk')
    await writer.close()
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true,
      value: () => Promise.resolve(folder),
    })
  })
  await context.setOffline(true)
  try {
    await button(page, 'Create a local vault').click()
    await button(page, 'Use a folder on this device').click()
    await button(page, 'Open and sync this folder').click()
    await expect(page.locator('.treeActions').locator('..')).toBeVisible()
    await expect(page.getByText('Field report', { exact: true }).first()).toBeVisible()
    await note(page, 'New report', 'A note written offline')
    await button(page, 'Sync activity').click()
    const disk = () =>
      page.evaluate(async () => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Test folder')
        try {
          return await (await (await folder.getFileHandle('New report.md')).getFile()).text()
        } catch {
          return null
        }
      })
    await expect
      .poll(
        async () =>
          (await disk()) === 'A note written offline' ||
          (await button(page, 'Approve reviewed change').isVisible()),
      )
      .toBe(true)
    if (await button(page, 'Approve reviewed change').isVisible())
      await button(page, 'Approve reviewed change').click()
    await expect.poll(disk).toBe('A note written offline')
    await expect(page.locator('main')).toContainText('0 pending operations')
    await button(page, 'Disconnect storage').click()
    await button(page, 'Disconnect and keep local files').click()
    await expect(page.locator('main')).toContainText('Local vault')
    expect(await disk()).toBe('A note written offline')
  } finally {
    await context.setOffline(false)
  }
})

test('search and the command palette wait for the typed query before opening a note', async ({
  page,
}) => {
  await createVault(page, 'Quick searches')
  await note(page, 'Meadow', 'Nearby [[Getting started]]')
  await button(page, 'Search').click()
  const find = page.getByLabel('Search notes', { exact: true })
  await find.fill('file:Meadow')
  const hits = page.locator('main .hits')
  await expect(hits.locator('b')).toHaveText(['Meadow'])
  // Submit before the worker has finished. The previous hit includes the new
  // title in its snippet, but a file filter must only match its own path.
  await find.fill('file:"Getting started"')
  await find.press('Enter')
  await expect(page.locator('.breadcrumb')).toContainText('Getting started')

  await page.keyboard.press('Control+k')
  const palette = dialog(page).getByLabel('Search or jump to', { exact: true })
  await palette.fill('file:"Getting started"')
  await expect(dialog(page).locator('.hits b')).toHaveText(['Getting started'])
  await palette.fill('file:Meadow')
  await palette.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('.breadcrumb')).toContainText('Meadow')

  await button(page, 'Search').click()
  await find.fill('file:Meadow')
  await expect(hits.locator('b')).toHaveText(['Meadow'])
  await find.fill('file:Absent')
  await find.press('Enter')
  await expect(hits).toContainText('No matches.')
  await expect(hits.locator('button')).toHaveCount(0)
})

test('reports a lost database and restores the independently exported notes and backlinks', async ({
  page,
  context,
}) => {
  await createVault(page, 'Recovery exercise')
  await note(page, 'Log', 'On the trail [[Getting started]] #field')
  const pending = page.waitForEvent('download')
  await button(page, 'Export vault').click()
  const file = await pending
  const original = await readFile(await file.path())
  const before = await readZip(new Blob([new Uint8Array(original)]))
  expect(before.verified).toBe(true)
  // Each test uses a new Playwright context on the isolated loopback origin.
  // Close its app tab first to release the IndexedDB connection.
  const last = await page.evaluate(() => localStorage.getItem('folio:last'))
  const address = new URL(page.url()).origin
  if (!last || address !== 'http://127.0.0.1:4173') throw Error('Unexpected test origin')
  const clean = await context.newPage()
  await clean.goto(address + '/mark-light.png')
  await page.close()
  expect(page.isClosed()).toBe(true)
  await clean.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      // WebKit can deliver the close event before its storage process releases the
      // connection. A blocked request remains pending until all connections close.
      let timer: number | undefined
      const req = indexedDB.deleteDatabase('folio-v1')
      req.onerror = () => {
        clearTimeout(timer)
        reject(req.error)
      }
      req.onblocked = () => {
        timer = window.setTimeout(
          () => reject(Error('The original test context is still connected')),
          8000,
        )
      }
      req.onsuccess = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  expect(
    await clean.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
  ).not.toContain('folio-v1')
  expect(await clean.evaluate(() => localStorage.getItem('folio:last'))).toBe(last)
  await clean.goto(address)
  await expect(clean.getByText(/previous vault is missing/)).toBeVisible()
  await button(clean, 'Import an existing vault').click()
  await clean
    .locator('input[accept=".zip"]')
    .setInputFiles({ name: 'Recovered.zip', mimeType: 'application/zip', buffer: original })
  await expect(dialog(clean)).toContainText('Backup verified')
  await clean.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(clean), 'Import as new vault').click()
  await expect(dialog(clean)).toHaveCount(0)
  await button(clean, 'Search').click()
  await clean.getByLabel('Search notes').fill('file:"Getting started"')
  await clean.locator('main .hits button').filter({ hasText: 'Getting started' }).first().click()
  await expect(clean.locator('.rightSide details').filter({ hasText: 'Backlinks' })).toContainText(
    'Log',
  )
  const restored = clean.waitForEvent('download')
  await button(clean, 'Export vault').click()
  const body = await readFile(await (await restored).path())
  const after = await readZip(new Blob([new Uint8Array(body)]))
  expect(after.verified).toBe(true)
  const noteMap = (result: typeof before) =>
    Object.fromEntries(result.items.map((x) => [x.file.path, x.file.text]))
  expect(noteMap(after)).toEqual(noteMap(before))
})

test('recompleting a task in live editing does not duplicate the next occurrence', async ({ page }) => {
  await createVault(page)
  await note(
    page,
    'Supplies',
    '- [ ] Inspect headlamp @due(2027-01-31) @repeat(monthly)\n\nKeep spare batteries.',
  )
  const boxes = page.locator('.cm-content input[aria-label="Toggle task"]')
  await expect(boxes).toHaveCount(1)
  await boxes.first().click()
  await expect(boxes).toHaveCount(2)
  await boxes.first().click()
  await expect(boxes.first()).not.toBeChecked()
  await boxes.first().click()
  await expect(boxes.first()).toBeChecked()
  await expect(boxes).toHaveCount(2)
  await button(page, 'Source').click()
  await expect(editor(page)).toContainText('- [ ] Inspect headlamp @due(2027-02-28)')
  await expect(editor(page)).toContainText('Keep spare batteries.')
})

test('renders a local PDF and keeps malformed originals downloadable', async ({ page }) => {
  await createVault(page)
  await note(page, 'Trails', 'Hiking map\n')
  const input = page.locator('input[type=file][aria-label="Attachments"]')
  await input.setInputFiles([
    { name: 'Hills.pdf', mimeType: 'application/pdf', buffer: Buffer.from(testPdf()) },
    { name: 'Damaged.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\ntruncated') },
  ])
  await button(page, 'Source').click()
  await expect(editor(page)).toContainText('Hills.pdf')
  await page.locator('.leaf[title="Attachments/Hills.pdf"]').click()
  const text = page.locator('.pdfView pre')
  await expect(text).toHaveText('Ridge line')
  await button(page, 'Next PDF page').click()
  await expect(text).toHaveText('Valley floor')
  await expect(button(page, 'Next PDF page')).toBeDisabled()
  await button(page, 'Zoom PDF in').click()
  await expect(button(page, '125%')).toBeVisible()
  await expect(page.locator('.pdfView canvas')).toHaveAttribute('aria-busy', 'false')
  await button(page, 'Previous PDF page').click()
  await expect(text).toHaveText('Ridge line')
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Next PDF page').click()
  await expect(text).toHaveText('Valley floor')
  await fits(page)
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.locator('.leaf[title="Attachments/Damaged.pdf"]').click()
  await expect(page.locator('.pdfView [role=alert]')).toContainText('could not be previewed')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Download attachment').click(),
  ])
  expect(await readFile(await download.path(), 'utf8')).toBe('%PDF-1.4\ntruncated')
})

test('cancels ZIP import and verification without a partial vault or a download, then retries', async ({
  page,
}) => {
  const content = 'Verify the last note · 川'
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  await writer.add('Notebook.md', new BlobReader(new Blob([content])))
  const file = {
    name: 'Notebook.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(await (await writer.close()).arrayBuffer()),
  }
  const downloads: string[] = []
  page.on('download', (item) => downloads.push(item.suggestedFilename()))
  await page.goto('/')
  // Pause just before the real digest of this note resolves. This controls the
  // timing of cancellation without changing a single byte or checksum.
  const pause = (occurrence: number) =>
    page.evaluate(
      ({ content, occurrence }) => {
        const proto = Object.getPrototypeOf(crypto.subtle) as SubtleCrypto
        const original = proto.digest
        proto.digest = async function (algorithm, data) {
          const digest = await original.call(this, algorithm, data)
          if (new TextDecoder().decode(data) === content && --occurrence === 0) {
            proto.digest = original
            document.body.dataset.checksum = 'waiting'
            await new Promise<void>((resolve) =>
              document.addEventListener('resume-checksum', () => resolve(), { once: true }),
            )
            delete document.body.dataset.checksum
          }
          return digest
        }
      },
      { content, occurrence },
    )
  const resume = () => page.evaluate(() => document.dispatchEvent(new Event('resume-checksum')))
  const held = () => expect(page.locator('body')).toHaveAttribute('data-checksum', 'waiting')
  await button(page, 'Import an existing vault').click()
  const input = page.locator('input[accept=".zip"]')
  await pause(1)
  await input.setInputFiles(file)
  await held()
  await button(dialog(page), 'Cancel').click()
  await resume()
  await expect(dialog(page)).toContainText('Import cancelled. No changes made.')
  await expect(button(dialog(page), 'Import as new vault')).toHaveCount(0)
  await input.setInputFiles(file)
  await page.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(page), 'Import as new vault').click()
  await expect(editor(page)).toContainText(content)
  const start = button(page.locator('footer'), 'Export vault')
  for (const [at, label] of [
    [1, 'Packing ZIP'],
    [2, 'Verifying ZIP'],
  ] as const) {
    await pause(at)
    await start.click()
    await held()
    const progress = page.locator('.toast').filter({ hasText: label })
    await button(progress, 'Cancel').click()
    await resume()
    await expect(progress).toHaveCount(0)
    await expect(page.getByText('Export cancelled.', { exact: true })).toBeVisible()
    expect(downloads).toHaveLength(0)
  }
  await page.reload()
  await expect(editor(page)).toContainText(content)
  const saved = page.waitForEvent('download')
  await start.click()
  const bytes = new Uint8Array(await readFile(await (await saved).path()))
  const verified = await readZip(new Blob([bytes]))
  expect(verified.verified).toBe(true)
  expect(verified.items).toHaveLength(1)
  expect(verified.items[0].file.text).toBe(content)
  expect(downloads).toHaveLength(1)
})

test('attachment reads stay with the originating note and remain cancellable', async ({ page }) => {
  await createVault(page)
  await note(page, 'Neighbour', 'Keep this note untouched')
  await note(page, 'Journal', 'Morning walk\n')
  await page.evaluate(() => {
    const stream = File.prototype.stream
    File.prototype.stream = function () {
      if (!this.name.startsWith('Late')) return stream.call(this)
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          document.body.dataset.reading = 'yes'
          document.addEventListener(
            'finish-reading',
            () => {
              controller.enqueue(new TextEncoder().encode('late'))
              controller.close()
            },
            { once: true },
          )
        },
      })
    }
  })
  const choose = (name: string) =>
    page.locator('input[type=file][aria-label="Attachments"]').setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from('late'),
    })
  const progress = page.locator('.attachmentProgress')
  await choose('Late arrival.txt')
  await expect(progress).toContainText('Journal.md')
  await expect(page.locator('body')).toHaveAttribute('data-reading', 'yes')
  await page.locator('.leaf[title="Neighbour.md"]').click()
  await expect(editor(page)).toContainText('Keep this note untouched')
  await page.evaluate(() => document.dispatchEvent(new Event('finish-reading')))
  await expect(progress).toHaveCount(0)
  await expect(editor(page)).not.toContainText('Late arrival')
  await page.locator('.leaf[title="Journal.md"]').click()
  await button(page, 'Source').click()
  await expect(editor(page)).toContainText('Attachments/Late arrival.txt')
  await choose('Late cancel.txt')
  await button(progress, 'Cancel').click()
  await expect(page.getByText(/Transfer cancelled/)).toBeVisible()
  await page.reload()
  await expect(editor(page)).toContainText('Late arrival.txt')
  await expect(editor(page)).not.toContainText('Late cancel.txt')
  await expect(page.locator('.leaf[title="Attachments/Late cancel.txt"]')).toHaveCount(0)
})

test('browses incoming and outgoing links, then reveals and opens a node with the keyboard', async ({
  page,
}) => {
  await createVault(page)
  await note(page, 'Alpine peat', '[[Getting started]] [[Water]]')
  await note(page, 'Water', '[[Alpine peat]]')
  await button(page, 'Graph').click()
  await expect(page.locator('.legend')).toContainText('3 nodes')
  await button(page, 'Browse graph').click()
  const picker = dialog(page)
  await expect(picker.getByRole('heading', { name: 'Water.md' })).toBeVisible()
  await button(picker, 'Links here · 1').click()
  await expect(picker.locator('.browseRows button')).toHaveCount(1)
  await picker.locator('.browseRows button').click()
  await button(picker, 'Links from here · 2').click()
  await expect(picker.locator('.browseRows button')).toHaveCount(2)
  await button(picker, 'Show on graph').click()
  const canvas = page.locator('.graphPlot canvas[tabindex]')
  await expect(canvas).toBeFocused()
  await expect(page.locator('.graphPlot [role=status]')).toContainText('Alpine peat.md')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.graphPlot [role=status]')).not.toContainText('Alpine peat.md')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(page.locator('.breadcrumb')).toContainText('Alpine peat')
})

test('selecting a note reveals its full tab without moving the page', async ({ page }) => {
  await createVault(page)
  await page.setViewportSize({ width: 1120, height: 780 })
  for (const name of ['Boardwalk', 'Estuary', 'Foreshore', 'Tree line', 'Woodland']) {
    await note(page, name + ' count in October', 'Observed on a clear day')
  }
  const strip = page.locator('.tabScroll')
  const active = strip.locator('.tab.current')
  await expect(active).toContainText('Woodland')
  const fullyVisible = () =>
    active.evaluate((tab) => {
      const bounds = tab.getBoundingClientRect(),
        viewport = tab.parentElement!.getBoundingClientRect()
      return (
        bounds.left >= viewport.left - 1 && bounds.right <= viewport.right + 1 && window.scrollY === 0
      )
    })
  expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect.poll(fullyVisible).toBe(true)
  await button(page, 'Graph').click()
  await expect(active).toContainText('Graph')
  await expect.poll(fullyVisible).toBe(true)
  await strip.getByRole('button', { name: 'Woodland count in October', exact: true }).click()
  await expect(active.getByRole('button').first()).toHaveAttribute('aria-current', 'page')
  await page.setViewportSize({ width: 1000, height: 740 })
  await expect.poll(fullyVisible).toBe(true)
})

test('the installed shell includes readable third-party notices while offline', async ({
  page,
  context,
}) => {
  await createVault(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  await context.setOffline(true)
  try {
    await button(page.locator('.rail'), 'Settings').click()
    await expect(page.getByRole('heading', { name: 'About Notive' })).toBeVisible()
    await button(page, 'Third-party notices').click()
    const component = dialog(page).getByLabel('Component')
    await expect(component).toBeVisible()
    const option = await component.locator('option').filter({ hasText: 'elkjs@' }).textContent()
    await component.selectOption({ label: option! })
    await expect(dialog(page).getByRole('region', { name: 'Licence text' })).toContainText(
      'https://github.com/kieler/elkjs/tree/',
    )
    await page.keyboard.press('Escape')
    await expect(button(page, 'Third-party notices')).toBeFocused()
  } finally {
    await context.setOffline(false)
  }
})
