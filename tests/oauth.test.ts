import { expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { calculatePKCECodeChallenge } from 'oauth4webapi'
import { SessionCore } from '../apps/server/session-core.ts'
import { Broker } from '../apps/server/oauth.ts'
import { api } from '../apps/server/protocol.ts'
import { credentialKey, secret, unseal } from '../packages/security/secrets.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { id, sha } from '../packages/core/bytes.ts'
import type { Cloud } from '../packages/types/index.ts'

const origin = 'https://vault.example'
type Handler = (req: unknown, reply: unknown) => Promise<unknown>
async function harness(kind: Cloud, scopes?: string) {
  const db = openRegistry(':memory:'),
    key = await credentialKey(secret()),
    clientSecret = secret(),
    access = secret(),
    refresh = secret()
  const account = id(),
    clientId = id()
  const headers = { 'x-folio-account': await sha(kind + ':' + account) }
  let identityAccount = account
  let onExchange: (() => void) | undefined
  let current: string | undefined,
    used = 0,
    renewals = 0,
    deny = false,
    challenge = ''
  const sessions = new SessionCore(db, {
    key,
    providers: { [kind]: { clientId, clientSecret } },
    hosted: true,
    origin,
    secure: true,
    allowed: [origin],
  })
  sessions.current = async () => current
  sessions.open = async (_r, _reply, user) => {
    current = user
  }
  const send: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/token')) {
      used++
      const body = new URLSearchParams(String(init!.body))
      expect(body.get('client_id')).toBe(clientId)
      expect(body.get('client_secret')).toBe(clientSecret)
      if (body.get('grant_type') === 'refresh_token') {
        renewals++
        expect(body.get('refresh_token')).toBe(refresh)
        if (deny) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({ access_token: access, token_type: 'bearer', expires_in: 3600 })
      }
      const verifier = body.get('code_verifier')!
      onExchange?.()
      expect(await calculatePKCECodeChallenge(verifier)).toBe(challenge)
      expect(body.get('redirect_uri')).toBe(origin + api + '/cloud/' + kind + '/callback')
      return Response.json({
        access_token: access,
        refresh_token: refresh,
        token_type: 'Bearer',
        expires_in: 30,
        scope: scopes,
      })
    }
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + access)
    if (url.pathname.endsWith('/get_current_account'))
      return Response.json({ account_id: identityAccount })
    if (url.pathname.endsWith('/about')) return Response.json({ user: { permissionId: account } })
    if (url.pathname.endsWith('/approot'))
      return Response.json({ id: 'root', folder: {}, parentReference: { driveId: account } })
    if (url.pathname.endsWith('/list_folder'))
      return Response.json({ entries: [], has_more: false, cursor: '1' })
    throw Error('Unexpected provider request in OAuth simulation.')
  }
  const routes = new Map<string, Handler>()
  const capture =
    (method: string) =>
    (path: string, ...args: unknown[]) =>
      routes.set(method + path, args.at(-1) as Handler)
  const broker = new Broker(sessions, send)
  broker.register({ post: capture('POST'), get: capture('GET') } as unknown as FastifyInstance)
  const cookies: Record<string, string> = {}
  const reply = {
    setCookie(k: string, v: string) {
      cookies[k] = v
    },
    clearCookie(k: string) {
      delete cookies[k]
    },
    redirect(to: string) {
      return to
    },
  }
  const invoke = (name: string, data = {}) =>
    routes.get(
      (['callback', 'vaults'].includes(name) ? 'GET' : 'POST') + api + '/cloud/:kind/' + name,
    )!({ params: { kind }, cookies, headers, ...data }, reply)
  const begin = async () => {
    const result = (await invoke('authorize', { body: { returnOrigin: origin, renew: true } })) as {
      url: string
    }
    const u = new URL(result.url)
    challenge = u.searchParams.get('code_challenge')!
    return u
  }
  const finish = (state: string, source = cookies) =>
    invoke('callback', {
      cookies: source,
      url: '/callback?' + new URLSearchParams({ state, code: id() }),
    })
  return {
    db,
    key,
    begin,
    finish,
    invoke,
    cookies,
    account,
    access,
    refresh,
    clientSecret,
    signOut: () => {
      current = undefined
    },
    signIn: (user: string) => {
      current = user
    },
    stats: () => ({ used, current, renewals }),
    changeIdentity: () => {
      identityAccount = id()
    },
    duringExchange: (action: () => void) => {
      onExchange = action
    },
    deny: () => {
      deny = true
    },
  }
}
for (const provider of ['google', 'onedrive', 'dropbox'] as const) {
  it(
    'closes a ' + provider + ' refusal only for the requesting browser and preserves linked storage',
    async () => {
      const h = await harness(provider)
      try {
        const result = '/?connection_error=' + provider
        async function refuse() {
          const state = (await h.begin()).searchParams.get('state')!
          const url =
            '/callback?' +
            new URLSearchParams({
              state,
              error: 'access_denied',
              error_description: 'Synthetic private detail',
            })
          const binding = { ...h.cookies }
          const digest = await sha(state)
          const pending = () => h.db.one('SELECT digest FROM auth_states WHERE digest=?', digest)
          expect(await h.invoke('callback', { url, cookies: {} })).toBe(result)
          expect(pending()).toBeDefined()
          expect(await h.invoke('callback', { url })).toBe(result)
          expect(h.cookies).not.toHaveProperty('folio-oauth-binding')
          expect(pending()).toBeUndefined()
          expect(await h.finish(state, binding)).toBe(result)
        }
        await refuse()
        expect(h.stats()).toEqual({ current: undefined, used: 0, renewals: 0 })
        expect(h.db.one('SELECT id FROM users')).toBeUndefined()
        expect(h.db.one('SELECT account FROM cloud')).toBeUndefined()
        expect(await h.finish((await h.begin()).searchParams.get('state')!)).toBe(
          '/?connected=' + provider,
        )
        const prior = h.stats()
        const linked = h.db.one<{ encrypted: string }>('SELECT encrypted FROM cloud')!.encrypted
        await refuse()
        expect(h.stats()).toEqual(prior)
        expect(
          h.db.one<{ encrypted: string }>('SELECT encrypted FROM cloud')?.encrypted === linked,
        ).toBe(true)
      } finally {
        h.db.close()
      }
    },
  )
}

it('requires matching state, callback cookie and PKCE, rejects replay and stores encrypted tokens only', async () => {
  const h = await harness('dropbox')
  try {
    const u = await h.begin(),
      state = u.searchParams.get('state')!
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('token_access_type')).toBe('offline')
    expect(u.href.includes(h.clientSecret)).toBe(false)
    const cookies = { ...h.cookies }
    expect(await h.finish('wrong')).toContain('connection_error')
    expect(await h.finish(state, {})).toContain('connection_error')
    expect(h.stats().used).toBe(0)
    expect(await h.finish(state)).toBe('/?connected=dropbox')
    expect(await h.finish(state, cookies)).toContain('connection_error')
    expect(h.stats().used).toBe(1)
    const row = h.db.one<{ user: string; account: string; encrypted: string }>('SELECT * FROM cloud')!
    expect(row.account).toBe(h.account)
    const ciphertext = row.encrypted
    expect(ciphertext.includes(h.access)).toBe(false)
    expect(ciphertext.includes(h.refresh)).toBe(false)
    const raw = await unseal(
      h.key,
      JSON.stringify(['cloud', row.user, 'dropbox', h.account]),
      row.encrypted,
    )
    expect(JSON.parse(raw).refresh).toBe(h.refresh)
    await Promise.all([h.invoke('vaults'), h.invoke('vaults')])
    expect(h.stats().renewals).toBe(1)
    const info = (await h.invoke('authorize', { body: { returnOrigin: origin } })) as { link: string }
    expect(info.link).toBe(await sha(row.user + ':dropbox:' + row.account))
    expect(JSON.stringify(info).includes(h.access)).toBe(false)
    await h.invoke('disconnect')
    await expect(h.invoke('vaults')).rejects.toThrow()
  } finally {
    h.db.close()
  }
})
it('rejects expired state, external redirect origins and revoked refresh grants', async () => {
  const h = await harness('dropbox')
  try {
    await expect(
      h.invoke('authorize', { body: { returnOrigin: 'https://untrusted.invalid' } }),
    ).rejects.toThrow()
    const stale = await h.begin()
    h.db.run('UPDATE auth_states SET expires=0')
    expect(await h.finish(stale.searchParams.get('state')!)).toContain('connection_error')
    expect(h.stats().used).toBe(0)
    const fresh = await h.begin()
    expect(await h.finish(fresh.searchParams.get('state')!)).toContain('connected=dropbox')
    h.deny()
    await expect(h.invoke('vaults')).rejects.toThrow()
    expect(h.stats().renewals).toBe(1)
  } finally {
    h.db.close()
  }
})
for (const [provider, narrow, broad] of [
  [
    'dropbox',
    'account_info.read files.metadata.read files.content.read files.content.write',
    'account_info.read files.metadata.read files.content.read files.content.write sharing.write',
  ],
  ['google', 'https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive'],
  ['onedrive', 'Files.ReadWrite.AppFolder', 'Files.ReadWrite.All'],
] as const) {
  it('requests only scoped access and rejects broader ' + provider + ' grants', async () => {
    for (const scopes of [narrow, broad]) {
      const h = await harness(provider, scopes)
      try {
        const url = await h.begin()
        expect(url.searchParams.get('scope')).toContain(narrow)
        const result = await h.finish(url.searchParams.get('state')!)
        expect(result).toBe(
          '/?' + (scopes === narrow ? 'connected' : 'connection_error') + '=' + provider,
        )
        expect(!!h.stats().current).toBe(scopes === narrow)
      } finally {
        h.db.close()
      }
    }
  })
}

it('rejects a different identity after provider refresh and rejects absent required scopes', async () => {
  const h = await harness('dropbox')
  try {
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    h.changeIdentity()
    await expect(h.invoke('vaults')).rejects.toThrow()
  } finally {
    h.db.close()
  }
  const partial = await harness('dropbox', 'account_info.read files.metadata.read')
  try {
    expect(await partial.finish((await partial.begin()).searchParams.get('state')!)).toContain(
      'connection_error',
    )
    expect(partial.db.one('SELECT * FROM cloud')).toBeUndefined()
  } finally {
    partial.db.close()
  }
})
it('does not relink a disconnected account during an in-flight code exchange', async () => {
  const h = await harness('dropbox')
  try {
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    const state = (await h.begin()).searchParams.get('state')!
    h.duringExchange(() => {
      h.db.run('DELETE FROM auth_states')
      h.db.run('DELETE FROM cloud')
    })
    expect(await h.finish(state)).toContain('connection_error')
    expect(h.db.one('SELECT * FROM cloud')).toBeUndefined()
  } finally {
    h.db.close()
  }
})

it('keeps server vaults reachable only by the original login after removing the last hosted provider token', async () => {
  const h = await harness('dropbox')
  try {
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    const owner = h.stats().current!
    const original = await h.invoke('authorize', { body: { returnOrigin: origin } })
    const vault = id()
    h.db.run('INSERT INTO vaults VALUES (?,?,?,?)', vault, owner, 'Work', Date.now())
    h.db.run('INSERT INTO sessions VALUES (?,?,?,?)', id(), owner, Date.now() + 60000, Date.now())
    await h.invoke('disconnect')
    expect(h.db.one('SELECT * FROM cloud')).toBeUndefined()
    expect(h.db.one('SELECT user FROM sessions WHERE user=?', owner)).toBeUndefined()
    const recovery = h.db.one<{ user: string; fingerprint: string }>('SELECT * FROM login_recovery')
    expect(recovery?.user).toBe(owner)
    expect(recovery?.fingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(recovery)).not.toContain(h.account)
    const other = id()
    h.db.run('INSERT INTO users VALUES (?,?,?,?)', other, 'other', 'password-hash', Date.now())
    h.signIn(other)
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connection_error')
    expect(h.db.one('SELECT * FROM cloud')).toBeUndefined()
    h.signOut()
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    expect(h.stats().current).toBe(owner)
    expect(await h.invoke('authorize', { body: { returnOrigin: origin } })).toEqual(original)
    expect(h.db.one('SELECT id FROM vaults WHERE owner=?', owner)).toEqual({ id: vault })
    expect(h.db.one('SELECT * FROM login_recovery')).toBeUndefined()
  } finally {
    h.db.close()
  }
})
it('keeps an independent login and its sessions when detaching the only provider', async () => {
  const h = await harness('dropbox')
  try {
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    const owner = h.stats().current!
    h.db.run('UPDATE users SET password=? WHERE id=?', id(), owner)
    h.db.run('INSERT INTO sessions VALUES (?,?,?,?)', id(), owner, Date.now() + 60000, Date.now())
    expect(await h.invoke('disconnect')).toEqual({ ok: true, signedOut: false })
    expect(h.db.one('SELECT * FROM login_recovery')).toBeUndefined()
    expect(h.db.one('SELECT user FROM sessions WHERE user=?', owner)).toEqual({ user: owner })
    expect(h.db.one('SELECT user FROM cloud WHERE user=?', owner)).toBeUndefined()
  } finally {
    h.db.close()
  }
})
it('does not treat a disconnected secondary provider as a way back into the account', async () => {
  const h = await harness('dropbox')
  try {
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    const owner = h.stats().current!
    h.db.run('INSERT INTO cloud VALUES (?,?,?,?)', owner, 'google', id(), 'unused')
    await h.invoke('disconnect')
    expect(h.db.one('SELECT * FROM login_recovery')).toBeUndefined()
    h.signOut()
    expect(await h.finish((await h.begin()).searchParams.get('state')!)).toContain('connected=')
    expect(h.stats().current).not.toBe(owner)
  } finally {
    h.db.close()
  }
})
