import { expect, it } from 'vitest'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { calculatePKCECodeChallenge } from 'oauth4webapi'
import type { FastifyInstance } from 'fastify'
import { id } from '../packages/core/bytes.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { credentialKey, secret } from '../packages/security/secrets.ts'
import { oidcRoutes } from '../apps/server/oidc.ts'
import type { Sessions } from '../apps/server/auth.ts'
import { api } from '../apps/server/protocol.ts'

type Handler = (request: unknown, reply: unknown) => Promise<unknown>
async function oidc() {
  const origin = 'https://vault.example',
    issuer = 'https://accounts.example',
    user = id(),
    password = secret()
  const keys = await generateKeyPair('RS256'),
    other = await generateKeyPair('RS256')
  const key = await credentialKey(secret()),
    clientId = id(),
    clientSecret = secret()
  const db = openRegistry(':memory:')
  db.run('INSERT INTO users VALUES (?,?,?,?)', user, 'test', 'hash', 0)
  const routes = new Map<string, Handler>()
  const collect = (url: string, ...args: unknown[]) => routes.set(url, args.at(-1) as Handler)
  const app = { post: collect, get: collect } as unknown as FastifyInstance
  let current: string | undefined = user,
    subject = 'first',
    nonce = '',
    challenge = '',
    bad = false,
    uses = 0
  const sessions = {
    db,
    options: {},
    conf: { origin, key, oidc: { issuer, clientId, clientSecret } },
    current: async () => current,
    require: async () => {
      if (!current) throw Error('Signed out')
      return current
    },
    open: async (_r: unknown, _reply: unknown, authenticated: string) => {
      current = authenticated
    },
  }
  const transport: typeof fetch = async (input, init) => {
    const url = String(input)
    if (url === issuer + '/.well-known/openid-configuration')
      return Response.json({
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/keys',
        code_challenge_methods_supported: ['S256'],
        id_token_signing_alg_values_supported: ['RS256'],
        response_types_supported: ['code'],
      })
    if (url === issuer + '/keys')
      return Response.json({
        keys: [{ ...(await exportJWK(keys.publicKey)), kid: 'key', use: 'sig', alg: 'RS256' }],
      })
    if (url === issuer + '/token') {
      uses++
      const form = new URLSearchParams(String(init!.body))
      expect(await calculatePKCECodeChallenge(form.get('code_verifier')!)).toBe(challenge)
      expect(new Headers(init!.headers).get('authorization')?.startsWith('Basic ')).toBe(true)
      expect(form.get('redirect_uri')).toBe(origin + api + '/auth/oidc/callback')
      const jwt = await new SignJWT({ nonce, email: 'same@example.invalid' })
        .setIssuer(issuer)
        .setSubject(subject)
        .setIssuedAt()
        .setExpirationTime('5m')
        .setAudience(clientId)
        .setProtectedHeader({ alg: 'RS256', kid: 'key' })
        .sign(bad ? other.privateKey : keys.privateKey)
      return Response.json({
        id_token: jwt,
        token_type: 'Bearer',
        access_token: secret(),
        expires_in: 60,
      })
    }
    throw Error('Unexpected issuer call')
  }
  oidcRoutes(app, sessions as unknown as Sessions, async (value) => value === password, transport)
  const cookies: Record<string, string> = {}
  const reply = {
    redirect: (to: string) => to,
    setCookie: (key: string, val: string) => (cookies[key] = val),
    clearCookie: (key: string) => delete cookies[key],
  }
  const route = (kind: string, data: unknown) =>
    routes.get(api + '/auth/oidc/' + kind)!(
      { cookies, headers: { origin }, ...(data as object) },
      reply,
    )
  const start = async (mode: 'login' | 'link', value = password) => {
    const { url } = (await route('authorize', {
      body: mode === 'login' ? { mode } : { mode, password: value },
    })) as { url: string }
    const u = new URL(url)
    expect(u.searchParams.get('scope')).toBe('openid')
    expect(u.href.includes(clientSecret)).toBe(false)
    challenge = u.searchParams.get('code_challenge')!
    nonce = u.searchParams.get('nonce')!
    return u.searchParams.get('state')!
  }
  const finish = (state: string, jar = cookies) =>
    route('callback', { cookies: jar, url: '/callback?' + new URLSearchParams({ state, code: id() }) })
  return {
    db,
    user,
    start,
    finish,
    cookies,
    stats: () => ({ current, uses }),
    logout: () => {
      current = undefined
    },
    other: () => {
      subject = 'other'
    },
    tamper: () => {
      bad = true
    },
    wrongNonce: () => {
      nonce = id()
    },
    unlink: () => route('unlink', { body: { password } }),
  }
}
it('links only after password verification, signs in by subject and rejects replay and unknown subjects', async () => {
  const e = await oidc()
  try {
    await expect(e.start('link', 'wrong')).rejects.toThrow()
    const state = await e.start('link'),
      cookies = { ...e.cookies }
    expect(await e.finish(state, {})).toContain('connection_error')
    expect(await e.finish(state)).toContain('identityLinked')
    expect(await e.finish(state, cookies)).toContain('connection_error')
    expect(e.stats().uses).toBe(1)
    e.logout()
    expect(await e.finish(await e.start('login'))).toBe('/?connected=server')
    expect(e.stats().current).toBe(e.user)
    e.logout()
    e.other()
    expect(await e.finish(await e.start('login'))).toContain('connection_error')
    expect(e.stats().current).toBeUndefined()
  } finally {
    e.db.close()
  }
})
it('rejects forged signatures and mismatched nonces and removes a previous login binding', async () => {
  const e = await oidc()
  try {
    const state = await e.start('link')
    e.wrongNonce()
    expect(await e.finish(state)).toContain('connection_error')
    expect(await e.finish(await e.start('link'))).toContain('identityLinked')
    await e.unlink()
    expect(e.db.all('SELECT * FROM oidc_identities')).toHaveLength(0)
    e.tamper()
    expect(await e.finish(await e.start('link'))).toContain('connection_error')
    expect(e.db.all('SELECT * FROM oidc_identities')).toHaveLength(0)
  } finally {
    e.db.close()
  }
})
