import { expect, it } from 'vitest'
import { MemoryProvider } from '../packages/testing/provider.ts'
import { checkStorage } from '../packages/testing/storage-check.ts'
import { cloudCapabilities, HttpProvider, serverCapabilities } from '../packages/providers/index.ts'
import { api } from '../apps/server/protocol.ts'
import { appTransport, origin, site } from './server-fixture.ts'
import {
  callbackAddresses,
  checkDisconnect,
  checkExternalRename,
  checkFreshCopy,
  checkPeers,
  checkRecovery,
  checkResume,
} from '../scripts/live-cloud.ts'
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
it('derives exact HTTPS callback addresses without any account or network request', () => {
  expect(callbackAddresses('https://vault.example:8443/')).toEqual([
    'https://vault.example:8443/api/v1/cloud/dropbox/callback',
    'https://vault.example:8443/api/v1/cloud/google/callback',
    'https://vault.example:8443/api/v1/cloud/onedrive/callback',
  ])
  for (const value of [
    'http://localhost:4180',
    'https://vault.example/app',
    'https://vault.example/?extra',
    'https://vault.example/#test',
    'https://name@vault.example',
  ])
    expect(() => callbackAddresses(value)).toThrow()
})

it('refuses an unrelated peer, nonempty comparison folder or unexpected source without writing', async () => {
  const p = new MemoryProvider(),
    other = new MemoryProvider()
  other.account = 'different'
  await expect(checkPeers(p, other, p.account)).rejects.toThrow(/account binding/)
  other.account = p.account
  await other.folder('Existing')
  await expect(checkFreshCopy(p, other, p.account)).rejects.toThrow(/Empty new/)
  other.folders.clear()
  await expect(checkFreshCopy(p, other, p.account)).rejects.toThrow(/Synthetic files only/)
  expect(p.writes + other.writes).toBe(0)
})

it('refuses the optional unlink when the test session owns server vaults or other links', async () => {
  const provider = 'google',
    account = 'test',
    root = 'new'
  const run = [{ id: root, name: 'Trial' }]
  const client = new HttpProvider(
    { origin, provider, root, account },
    cloudCapabilities.google,
    async () => {
      throw Error('Unexpected file access')
    },
  )
  for (const info of [
    { vaults: [{ id: 'other' }], providers: [{ provider, account }] },
    {
      vaults: [],
      providers: [
        { provider, account },
        { provider: 'dropbox', account: 'other' },
      ],
    },
    { vaults: [], providers: [{ provider, account: 'other' }] },
  ]) {
    const urls: string[] = []
    await expect(
      checkDisconnect(
        client,
        async (url) => {
          urls.push(url)
          return Response.json(info)
        },
        run,
        async () => true,
      ),
    ).rejects.toThrow(/Isolated test user/)
    expect(urls).toEqual([origin + api + '/auth/account'])
  }
})

it('checks a provider-side rename by identity and content without issuing its own write', async () => {
  const remote = new MemoryProvider()
  const original = await remote.write('Recovery.md', new Blob(['preserve this']))
  await checkExternalRename(remote, remote.account, async () => {
    await remote.move(original, 'Observed rename.md')
  })
  expect(remote.writes).toBe(2)
  const changed = new MemoryProvider()
  const before = await changed.write('Recovery.md', new Blob(['before']))
  await expect(
    checkExternalRename(changed, changed.account, async () => {
      await changed.write('Observed rename.md', new Blob(['after']), before)
    }),
  ).rejects.toThrow(/preserved bytes/)
})

it('exercises extended operator checks against two local Fastify sessions and a real disk restart', async () => {
  const s = await site()
  let app = s.app
  try {
    const source = await s.create('Provider test'),
      target = await s.create('Comparison')
    const login = await app.inject({
      method: 'POST',
      url: api + '/auth/login',
      headers: s.headers,
      payload: { username: 'owner', password: s.password },
    })
    expect(login.statusCode).toBe(200)
    const other = login.cookies[0].name + '=' + login.cookies[0].value
    expect(other === s.auth.cookie).toBe(false)
    const client = (root: string, cookie: string) =>
      new HttpProvider(
        { provider: 'server', origin, root, account: s.user },
        serverCapabilities,
        appTransport(() => app, cookie),
      )
    const first = client(source, s.auth.cookie),
      second = client(source, other)
    await checkStorage(first, s.user)
    await checkRecovery(first, s.user)
    app = await s.restart()
    await checkResume(first, second, s.user)
    await checkPeers(first, second, s.user)
    const destination = client(target, other)
    await checkFreshCopy(first, destination, s.user)
    app = await s.restart()
    const paths = (await destination.list()).files.map((f) => f.path).sort()
    expect(paths).toEqual([
      'Attachments/check.bin',
      'Attachments/resumed.bin',
      'Completed/Checks.md',
      'Recovery.md',
      'Two clients.md',
    ])
    expect((await first.list()).files.map((f) => f.path).sort()).toEqual(paths)
  } finally {
    await s.close()
  }
}, 60000)
