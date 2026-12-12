import { it, expect } from 'vitest'
import { credentialKey, seal, secret, unseal } from '../packages/security/secrets.ts'
it('randomises encryption, authenticates the context and rejects damaged credentials', async () => {
  const key = await credentialKey(secret()),
    context = 'member:google'
  const payload = await seal(key, context, 'refresh value')
  expect(await unseal(key, context, payload)).toBe('refresh value')
  expect((await seal(key, context, 'refresh value')) === payload).toBe(false)
  await expect(unseal(key, 'other:google', payload)).rejects.toThrow()
  await expect(unseal(key, context, payload.slice(0, -5) + 'a')).rejects.toThrow()
  await expect(unseal(await credentialKey(secret()), context, payload)).rejects.toThrow()
  await expect(credentialKey('YWJj')).rejects.toThrow()
})
