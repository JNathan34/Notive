// Only the synthetic fixture below is used. The browser profile and service are ephemeral.
import { chromium, expect } from '@playwright/test'
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from '../apps/server/app.ts'
import { config } from '../apps/server/config.ts'
import { readZip } from '../packages/storage/archive.ts'
import { fieldAtlas } from '../packages/testing/field-atlas.ts'
import { ZipWriter, BlobReader, BlobWriter } from '@zip.js/zip.js'
import { button, dialog } from '../tests/e2e/steps.ts'

const out = resolve('docs/screenshots')
await mkdir(out, { recursive: true })
const data = fieldAtlas()
delete data['.obsidian/plugins/sample/main.js']
data['Maps/Overview.canvas'] = JSON.stringify(
  {
    nodes: [
      {
        id: 'a',
        type: 'text',
        color: '#7b57e5',
        text: 'Winter fieldwork\n\nCompare the northern transect with our October records. Which ponds stayed connected?',
        x: 300,
        y: 10,
        width: 285,
        height: 125,
      },
      {
        id: 'b',
        type: 'file',
        file: 'Field notes/Wetland survey.md',
        x: 0,
        y: 220,
        width: 245,
        height: 205,
        color: '#7b57e5',
      },
      {
        id: 'c',
        type: 'text',
        text: 'Morning walk\n\n08:15  Meet at the footbridge\n08:40  Take two readings\n09:30  Check the reed beds',
        x: 324,
        y: 234,
        width: 242,
        height: 163,
        color: '#438cbe',
      },
      {
        id: 'd',
        type: 'text',
        text: 'What to bring\n\nWaterproof notebook\nSample bottles\nTape measure\nBinoculars',
        x: 646,
        y: 221,
        width: 237,
        height: 180,
        color: '#cf7855',
      },
      {
        id: 'e',
        type: 'text',
        text: 'Update the habitat map and share the results with the restoration team.',
        x: 288,
        y: 487,
        width: 320,
        height: 91,
        color: '#309474',
      },
    ],
    edges: [
      ['a', 'b'],
      ['a', 'c'],
      ['a', 'd'],
      ['b', 'e'],
      ['c', 'e'],
      ['d', 'e'],
    ].map(([fromNode, toNode], i) => ({
      id: 'e' + i,
      fromNode,
      toNode,
      fromSide: 'bottom',
      toSide: 'top',
      toEnd: 'arrow',
    })),
  },
  null,
  2,
)
data['Field notes/Migratory birds.md'] =
  '# Migratory birds\n\nA pair of greylag geese settled on the western pool before dawn. The first waders landed along the shallow bank ten minutes later.\n\n## At the hide\n\nA loose line of knot followed the far shore. Compare the count with [[Spring arrivals]] and the new route in [[Wetland survey]].\n\n- [x] Record arrival times\n- [ ] Check the north bank at low tide\n- [ ] Add notes to the [[Species index]]\n\n#wetlands #migration\n'
data['Reference/Survey methods.md'] =
  '# Survey methods\n\nTake a reading from the same marker at each visit. Allow two minutes between readings.\n\n## Field kit\n\n- [ ] Calibrate the meter before leaving\n- [ ] Label the sample bottles\n- [x] Pack last month’s map\n\nCompare [[Wetland survey]] and [[Water quality]].\n'
const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
for (const [name, content] of Object.entries(data))
  await zip.add('Field atlas/' + name, new BlobReader(new Blob([content])))
const buffer = Buffer.from(await (await zip.close()).arrayBuffer())
const temp = await realpath(await mkdtemp(join(tmpdir(), 'notive-screens-')))
const app = await createServer(await config({ DATA_DIR: temp, BACKUP_INTERVAL_HOURS: '0' }))
let browser
try {
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  browser = await chromium.launch()
  const p = await browser.newPage({
    viewport: { width: 1416, height: 890 },
    deviceScaleFactor: 1.5,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'en-GB',
  })
  p.setDefaultTimeout(10000)
  const save = async (name) => {
    await p.mouse.move(1, 1)
    await p.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    await expect(p.locator('.toast.critical')).toHaveCount(0)
    await p.screenshot({ path: join(out, name + '.jpg'), quality: 95, animations: 'disabled' })
    console.log(name)
  }
  await p.goto(url)
  await p.getByText('Ready offline', { exact: true }).waitFor()
  await save('onboarding')
  await button(p, 'Import an existing vault').click()
  await p
    .locator('input[accept=".zip"]')
    .setInputFiles({ name: 'Field atlas.zip', mimeType: 'application/zip', buffer })
  await expect(dialog(p)).toContainText('48 notes')
  await p.getByLabel('Ask this browser to keep local data').uncheck()
  await button(dialog(p), 'Import as new vault').click()
  await expect(dialog(p)).toHaveCount(0)
  await button(p, 'Read').click()
  await expect(p.locator('.prose')).toContainText('Wetland survey')
  await expect(p.getByText('#wetlands', { exact: true }).first()).toBeVisible()
  const download = p.waitForEvent('download')
  await button(p.locator('footer'), 'Export vault').click()
  const example = await download
  const target = join(out, 'Field-atlas.zip')
  await example.saveAs(target)
  const verified = await readZip(new Blob([await readFile(target)]))
  const files = verified.items.filter((e) => e.file.kind !== 'folder')
  const folders = verified.items.filter((e) => e.file.kind === 'folder')
  if (
    !verified.verified ||
    files.length !== Object.keys(data).length ||
    folders.length !== new Set(Object.keys(data).map((p) => p.split('/')[0])).size
  )
    throw Error('Incomplete example export')
  for (const entry of files)
    if (data[entry.file.path] !== (entry.data ? await entry.data.text() : entry.file.text))
      throw Error('Changed example content')
  await button(p, 'Add favourite').click()
  await expect(button(p, 'Remove favourite')).toBeVisible()
  const tree = p.locator('.treeScroll')
  const open = async (name) => button(tree, name).click()
  await open('Migratory birds')
  await open('Water quality')
  await open('Wetland survey')
  await expect(p.locator('.prose')).toContainText('Wetland survey')
  await expect(p.locator('.toast')).toHaveCount(0, { timeout: 8000 })
  // Scroll a real file tree to the first complete folder in the screenshot.
  await tree.evaluate((el) => {
    el.scrollTop = 0
  })
  for (const folder of ['Attachments', 'Birds', 'Climate', 'Forests', 'Lakes']) {
    const toggle = tree.locator('button[aria-expanded="true"]').filter({ hasText: folder }).first()
    if (await toggle.count()) await toggle.click()
  }
  await tree.evaluate((el) => {
    el.scrollTop = 0
  })
  await save('reading')
  await p.emulateMedia({ colorScheme: 'dark' })
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark')
  await save('night')
  await p.emulateMedia({ colorScheme: 'light' })
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
  await button(p.locator('.rail'), 'Graph').click()
  await p.locator('.legend').waitFor()
  await expect(p.locator('.legend')).toContainText('48 nodes')
  await p.waitForTimeout(1600)
  await save('graph')
  await button(p.locator('.rail'), 'Canvas').click()
  await p.locator('main .menu button').filter({ hasText: 'Overview.canvas' }).click()
  await expect(p.locator('.boardCard')).toHaveCount(5)
  await button(p, 'Fit cards').click()
  await save('canvas')
  await button(p.locator('.rail'), 'Tasks').click()
  await expect(p.locator('main')).toContainText('sample bottles')
  await save('tasks')
  await button(p.locator('.rail'), 'Search').click()
  await p.getByLabel('Search notes').fill('wetland')
  await expect(p.locator('main')).toContainText('Wetland survey')
  await save('search')
  await open('Migratory birds')
  await button(p, 'Edit').click()
  await expect(p.locator('.cm-content')).toContainText('Migratory birds')
  await save('writing')
  await open('Wetland survey')
  await button(p, 'Read').click()
  await p.setViewportSize({ width: 390, height: 844 })
  await expect(button(p, 'More')).toBeVisible()
  await expect(p.locator('.prose')).toContainText('Field checklist')
  await save('mobile')
} finally {
  await browser?.close()
  await app.close()
  await rm(temp, { recursive: true, force: true })
}
