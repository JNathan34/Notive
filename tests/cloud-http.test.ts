import { it, expect } from 'vitest'
import { id, sha } from '../packages/core/bytes.ts'
import { checkStorage } from '../packages/testing/storage-check.ts'
import { cloudCapabilities, HttpProvider } from '../packages/providers/index.ts'
import { api } from '../apps/server/protocol.ts'
import { site, appTransport, origin } from './server-fixture.ts'
import { DropboxFixture } from './dropbox-fixture.ts'

it('exercises a hosted Dropbox login, renewal, storage check and disconnect through Fastify with simulated Dropbox', async () => {
  const fixture = new DropboxFixture()
  const original = globalThis.fetch
  globalThis.fetch = fixture.fetch
  let active: Awaited<ReturnType<typeof site>> | undefined
  try {
    const instance = (active = await site({
      DROPBOX_CLIENT_ID: fixture.client,
      DROPBOX_CLIENT_SECRET: fixture.secret,
      HOSTED_CLOUD: 'true',
    }))
    const { app, headers } = instance
    const cloud = api + '/cloud/dropbox'
    const begin = await app.inject({
      method: 'POST',
      url: cloud + '/authorize',
      headers,
      payload: { returnOrigin: origin },
    })
    expect(begin.statusCode).toBe(200)
    const query = new URL(begin.json().url).searchParams
    expect(query.get('code_challenge_method')).toBe('S256')
    expect(query.get('token_access_type')).toBe('offline')
    expect(query.get('redirect_uri')).toBe(origin + cloud + '/callback')
    fixture.challenge = query.get('code_challenge')!
    const binding = begin.cookies[0]
    const callback =
      cloud + '/callback?' + new URLSearchParams({ code: id(), state: query.get('state')! })
    expect((await app.inject(callback)).headers.location).toBe('/?connection_error=dropbox')
    const complete = () =>
      app.inject({ url: callback, headers: { cookie: binding.name + '=' + binding.value } })
    const returned = await complete()
    expect(returned.headers.location).toBe('/?connected=dropbox')
    expect((await complete()).headers.location).toBe('/?connection_error=dropbox')
    const login = returned.cookies.find((c) => c.name === 'folio-local-session')!
    expect(login.httpOnly).toBe(true)
    const cookie = login.name + '=' + login.value
    const auth = { ...headers, cookie, 'x-folio-account': await sha('dropbox:' + fixture.account) }
    expect(
      (await app.inject({ url: cloud + '/vaults', headers: { ...headers, cookie } })).statusCode,
    ).toBe(428)
    expect(
      (
        await app.inject({
          method: 'POST',
          url: cloud + '/vaults',
          headers: { ...auth, 'x-folio-account': await sha('dropbox:other') },
          payload: { name: 'Wrong account' },
        })
      ).statusCode,
    ).toBe(403)
    const list = await app.inject({ url: cloud + '/vaults', headers: auth })
    expect(list.json().vaults).toHaveLength(0)
    expect(fixture.rejected).toBe(1)
    expect(fixture.renewed).toBe(1)
    const created = await app.inject({
      url: cloud + '/vaults',
      method: 'POST',
      headers: auth,
      payload: { name: 'Trial' },
    })
    expect(created.json().id).toBe(fixture.root.id)
    const relink = await app.inject({
      method: 'POST',
      url: cloud + '/authorize',
      headers: auth,
      payload: { returnOrigin: origin },
    })
    expect(relink.json().account).toBe(fixture.account)
    expect(relink.body.includes(fixture.refresh)).toBe(false)
    expect(relink.body.includes(fixture.secret)).toBe(false)
    const server = await instance.restart()
    const wrong = new HttpProvider(
      { origin, provider: 'dropbox', root: fixture.root.id, account: 'another account' },
      cloudCapabilities.dropbox,
      appTransport(() => server, cookie),
    )
    await expect(
      wrong.write('Private.md', new Blob(['Never transfer this']), undefined, id()),
    ).rejects.toMatchObject({ status: 403 })
    expect(fixture.files.size).toBe(0)
    const provider = new HttpProvider(
      { origin, provider: 'dropbox', root: fixture.root.id, account: fixture.account },
      cloudCapabilities.dropbox,
      appTransport(() => server, cookie),
    )
    const check = await checkStorage(provider, fixture.account, true)
    expect(check.cursorObserved).toBe(true)
    expect(check.passed).toContain('Multi-chunk size attachment')
    expect(check.passed).toContain('Earlier provider version')
    expect(fixture.moves).toBe(1)
    expect(fixture.deleted).toBe(1)
    expect(fixture.files.size).toBe(2)
    fixture.revoked = true
    await expect(provider.health()).rejects.toThrow()
    const end = await server.inject({
      method: 'POST',
      url: cloud + '/disconnect',
      headers: auth,
      payload: {},
    })
    expect(end.statusCode).toBe(200)
    fixture.revoked = false
    await expect(provider.health()).rejects.toThrow()
    expect(fixture.files.size).toBe(2)
  } finally {
    globalThis.fetch = original
    await active?.close()
  }
}, 90000)
