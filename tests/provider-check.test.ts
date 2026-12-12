import { expect, it } from 'vitest'
import { MemoryProvider } from '../packages/testing/provider.ts'
import { checkStorage } from '../packages/testing/storage-check.ts'
it('exercises the operator test against a disposable in-memory provider', async () => {
  const p = new MemoryProvider()
  p.capabilities.history = false
  const result = await checkStorage(p, p.account)
  expect(result.passed).toHaveLength(15)
  expect(result.passed).toContain('Stale update rejected')
  expect(p.objects.size).toBe(2)
  const before = p.writes
  await expect(checkStorage(p, p.account)).rejects.toThrow()
  expect(p.writes).toBe(before)
})
it('refuses a different account before creating folders or notes', async () => {
  const p = new MemoryProvider()
  await expect(checkStorage(p, 'other')).rejects.toThrow()
  expect(p.writes).toBe(0)
  expect(p.folders.size).toBe(0)
})
