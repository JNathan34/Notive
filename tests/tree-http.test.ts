import { expect, it } from 'vitest'
import { account, filename, vault, googleScope, msScope, service } from './tree-fixture.ts'
import { api } from '../apps/server/protocol.ts'
import { id, sha } from '../packages/core/bytes.ts'
import { cloudCapabilities, HttpProvider, verifiedRead } from '../packages/providers/index.ts'
import { accountTransport, json } from '../packages/providers/http.ts'
import { threshold } from '../packages/providers/upload.ts'
import { appTransport, origin, site } from './server-fixture.ts'
import { checkDisconnect } from '../scripts/live-cloud.ts'

it.each(['google', 'onedrive'] as const)(
  'hosts a simulated %s session, staged transfer, external edit and renewal across a server restart',
  async (kind) => {
    const remote = service(kind)
    const original = globalThis.fetch
    globalThis.fetch = remote.upstream
    let setup: Awaited<ReturnType<typeof site>> | undefined
    try {
      const s = (setup = await site(remote.env))
      let server = s.app
      const prefix = '/cloud/' + kind
      const begin = await server.inject({
        method: 'POST',
        url: api + prefix + '/authorize',
        headers: s.headers,
        payload: { returnOrigin: origin },
      })
      expect(begin.statusCode).toBe(200)
      const auth = new URL(begin.json().url)
      expect(auth.host).toBe(kind === 'google' ? 'accounts.google.com' : 'login.microsoftonline.com')
      const query = auth.searchParams
      expect(query.get('scope')).toBe(kind === 'google' ? googleScope : 'offline_access ' + msScope)
      expect(query.get('prompt')).toBe(kind === 'onedrive' ? 'select_account' : 'consent')
      if (kind === 'google') expect(query.get('access_type')).toBe('offline')
      expect(query.get('code_challenge_method')).toBe('S256')
      expect(query.get('redirect_uri')).toBe(origin + api + prefix + '/callback')
      remote.controls.challenge = query.get('code_challenge')!
      const binding = begin.cookies[0]
      const returned = await server.inject({
        url:
          api + prefix + '/callback?' + new URLSearchParams({ code: id(), state: query.get('state')! }),
        headers: { cookie: binding.name + '=' + binding.value },
      })
      expect(returned.headers.location).toBe('/?connected=' + kind)
      const session = returned.cookies.find((c) => c.name === 'folio-local-session')!
      const send = appTransport(() => server, session.name + '=' + session.value)
      const link = await json<{ account: string; link: string }>(
        origin,
        prefix + '/authorize',
        { returnOrigin: origin },
        send,
      )
      expect(link.account).toBe(account)
      const bound = accountTransport(kind, account, send, link.link)
      expect(await json(origin, prefix + '/vaults', undefined, bound)).toEqual({
        vaults: [{ id: vault, name: vault }],
      })
      const open = (root: string) =>
        new HttpProvider(
          { origin, root, account, provider: kind, linkId: link.link },
          cloudCapabilities[kind],
          send,
        )
      await expect(open('outside').health()).rejects.toMatchObject({ status: 404 })
      const p = open(vault)
      const initial = await p.list()
      expect(initial.files).toHaveLength(0)
      const bytes = new Blob([new Uint8Array(threshold).fill(37), '日本語'])
      const file = await p.write(filename, bytes, undefined, id())
      expect(file.path).toBe(filename)
      expect((await verifiedRead(p, file)).hash).toBe(await sha(bytes))
      expect(remote.controls.downloads).toBe(1)
      server = await s.restart()
      remote.controls.expired = true
      expect((await p.health()).account).toBe(account)
      expect(remote.controls.renewals).toBe(1)
      const other = new Blob(['external edit'])
      remote.external(other)
      await expect(p.write(filename, bytes, file, id())).rejects.toMatchObject({ status: 412 })
      const changed = await p.list(initial.cursor)
      expect(changed.files).toHaveLength(1)
      expect((await verifiedRead(p, changed.files[0])).hash).toBe(await sha(other))
      remote.controls.revoked = true
      await expect(p.health()).rejects.toMatchObject({ status: 401 })
      remote.controls.revoked = false
      const roots = [{ id: vault, name: vault }]
      await expect(checkDisconnect(p, bound, roots, async () => false)).rejects.toThrow(/declined/)
      await expect(
        checkDisconnect(p, bound, [{ id: vault, name: 'Other' }], async () => true),
      ).rejects.toThrow(/Only vaults/)
      await checkDisconnect(p, bound, roots, async () => true)
      await expect(p.health()).rejects.toMatchObject({ status: 401 })
      expect(remote.bytes()).toBe(other)
    } finally {
      globalThis.fetch = original
      await setup?.close()
    }
  },
  60000,
)
