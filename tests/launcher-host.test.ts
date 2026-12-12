import { it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { samplePackage } from '../packages/testing/portable.ts'
import { sha } from '../packages/core/bytes.ts'
const run = promisify(execFile)
it('builds and verifies a self-contained launcher with only the Node runtime', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-preview-'))
  try {
    const file = join(dir, 'test.zip'),
      script = join(dir, 'folio.mjs')
    const pkg = await samplePackage()
    await writeFile(file, pkg)
    const args = ['scripts/make-launcher.ts', file, script]
    await run(process.execPath, args)
    await expect(run(process.execPath, args)).rejects.toThrow()
    await rm(file)
    const result = await run(process.execPath, [script, '--verify'], { cwd: dir, timeout: 10000 })
    expect(result.stdout).toContain(await sha(pkg))
    expect(result.stdout).toContain('No server started')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
