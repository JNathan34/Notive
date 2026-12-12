import { it, expect } from 'vitest'
import { samplePackage } from '../packages/testing/portable.ts'
import { sections } from '../scripts/standalone.ts'

it('mounts only web assets and notices and reconstructs every byte', async () => {
  const bytes = await samplePackage()
  const table = await sections(bytes)
  expect(table).toHaveLength(5)
  for (const [path, offset, length, method, n] of table) {
    const part = bytes.subarray(offset, offset + length)
    const out =
      method === 0
        ? part
        : new Uint8Array(
            await new Response(
              new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw')),
            ).arrayBuffer(),
          )
    expect(out.length).toBe(n)
    const original = path.endsWith('.txt') ? path.slice(1) : 'apps/web/dist' + path
    expect(new TextDecoder().decode(out)).toBe('test asset ' + original)
  }
  expect(table.some(([path]) => path === '/scripts/serve.mjs')).toBe(false)
})
it('rejects incomplete packages and never serves hidden or escaping paths', async () => {
  await expect(sections(await samplePackage(true))).rejects.toThrow()
  await expect(sections(await samplePackage(false, 'apps/web/dist/.env'))).rejects.toThrow()
  await expect(sections(await samplePackage(false, 'apps/web/dist/../outside.js'))).rejects.toThrow()
  await expect(sections(await samplePackage(false, 'apps/site/dist/.env'))).rejects.toThrow()
  await expect(sections(await samplePackage(false, 'apps/site/dist/local.key'))).rejects.toThrow()
  await expect(sections(await samplePackage(false, 'apps/web/dist/Notive-local.zip'))).rejects.toThrow()
})
it('serves the packaged guide separately from the app', async () => {
  const index = await sections(await samplePackage(false, 'apps/site/dist/help/index.html'))
  expect(index.map(([p]) => p)).toContain('/welcome/help/index.html')
  expect(index.map(([p]) => p)).toContain('/index.html')
})
