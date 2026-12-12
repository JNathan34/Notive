import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import type * as Checks from '../../packages/testing/directory.ts'

// Bundle only the test module. No test entry is exposed by the shipped server.
// Loading the harness on the loopback origin gives Chromium an isolated,
// secure storage context. Each exercise removes its own temporary directory.
test.use({ serviceWorkers: 'block' })
test('directory integrity, replica convergence and cached file metadata', async ({ page }) => {
  test.setTimeout(120000)
  const { build } = await import('vite')
  const result = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      target: 'es2022',
      lib: {
        entry: resolve('packages/testing/directory.ts'),
        name: 'FolioDirectoryTests',
        formats: ['iife'],
      },
    },
  })
  const single = Array.isArray(result) ? result[0] : result
  if (!('output' in single)) throw Error('Expected one in-memory output')
  const output = single.output.filter((f) => f.type === 'chunk')
  if (output.length !== 1 || output[0].type !== 'chunk') throw Error('Expected a single test script')
  const code = output[0].code
  await page.route('**/__folio-tests__/index.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Storage tests</title>' }),
  )
  await page.route('**/__folio-tests__/directory.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: code }),
  )
  await page.goto('/__folio-tests__/index.html')
  await page.addScriptTag({ url: '/__folio-tests__/directory.js' })
  const counts = await page.evaluate(async () => {
    const mod = (globalThis as typeof globalThis & { FolioDirectoryTests: typeof Checks })
      .FolioDirectoryTests
    const before = await indexedDB.databases()
    const reports = [
      await mod.browserFolderExercise(),
      await mod.twoReplicaExercise(),
      await mod.sameMetadataExercise(),
    ]
    const after = await indexedDB.databases()
    if (after.some((d) => !before.some((p) => p.name === d.name)))
      throw Error('Disposable databases left behind')
    return reports.map((rows) => rows.length)
  })
  expect(counts).toEqual([15, 8, 6])
})
