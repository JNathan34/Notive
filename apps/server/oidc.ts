import { z } from 'zod'
import * as oauth from 'oauth4webapi'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Sessions } from './auth.ts'
import { sha } from '../../packages/core/bytes.ts'
import { seal, unseal } from '../../packages/security/secrets.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { api, invalid } from './protocol.ts'

const base = api + '/auth/oidc'
const cookie = '__Host-folio-oidc'
const link = z.strictObject({ mode: z.literal('link'), password: z.string().min(1).max(1024) })
const start = z.union([link, z.strictObject({ mode: z.literal('login') })])
const proof = z.strictObject({
  verifier: z.string(),
  nonce: z.string(),
  issuer: z.string(),
  client: z.string(),
})
const limit = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }
type Verify = (value: string, encoded?: string | null) => Promise<boolean>
interface Pending {
  verifier: string
  purpose: string
  expires: number
  binding: string
  user: string | null
}

export function oidcRoutes(
  app: FastifyInstance,
  sessions: Sessions,
  verify: Verify,
  transport: typeof fetch = globalThis.fetch,
) {
  const { db, conf } = sessions,
    cfg = conf.oidc
  const password = async (req: FastifyRequest, value: string) => {
    const user = await sessions.require(req)
    const record = db.one<{ password: string | null }>('SELECT password FROM users WHERE id=?', user)
    if (
      !record?.password ||
      !(await verify(value, record.password)) ||
      (await sessions.current(req)) !== user
    )
      throw invalid(403)
    return user
  }
  // Allow removal even after the administrator turned discovery off.
  app.post(base + '/unlink', limit, async (req, reply) => {
    const user = await password(
      req,
      z.strictObject({ password: z.string().min(1).max(1024) }).parse(req.body).password,
    )
    db.tx(() => {
      db.run('DELETE FROM oidc_identities WHERE user=?', user)
      db.run('DELETE FROM sessions WHERE user=?', user)
      db.run('DELETE FROM auth_states WHERE user=?', user)
    })
    await sessions.open(req, reply, user)
    return { ok: true }
  })
  if (!cfg) return
  const redirect = conf.origin + base + '/callback'
  const options = () => ({ [oauth.customFetch]: transport, signal: AbortSignal.timeout(12000) })
  const client: oauth.Client = { client_id: cfg.clientId, id_token_signed_response_alg: 'RS256' }
  async function discover() {
    const issuer = new URL(cfg!.issuer)
    const response = await oauth.discoveryRequest(issuer, { ...options(), algorithm: 'oidc' })
    const meta = await oauth.processDiscoveryResponse(issuer, response)
    if (
      meta.issuer !== cfg!.issuer ||
      !meta.code_challenge_methods_supported?.includes('S256') ||
      !meta.id_token_signing_alg_values_supported?.includes('RS256') ||
      (meta.response_types_supported && !meta.response_types_supported.includes('code'))
    )
      throw new RequestError(503, 'The configured issuer must support code flow, S256 and RS256.')
    for (const endpoint of [meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri]) {
      if (!endpoint) throw invalid(503)
      const url = new URL(endpoint)
      if (url.protocol !== 'https:' || url.hash || url.username || url.password) throw invalid(503)
    }
    return meta
  }
  app.post(base + '/authorize', limit, async (req, reply) => {
    const input = start.parse(req.body)
    if (req.headers.origin !== conf.origin)
      throw new RequestError(400, 'Use the app on this server’s own HTTPS address.')
    const user = input.mode === 'link' ? await password(req, input.password) : null
    if (!user && (await sessions.current(req)))
      throw new RequestError(409, 'Sign out before using another login.')
    if (user && db.one('SELECT user FROM oidc_identities WHERE user=?', user))
      throw new RequestError(409, 'Unlink the existing identity first.')
    const meta = await discover()
    const state = oauth.generateRandomState(),
      digest = await sha(state),
      nonce = oauth.generateRandomNonce()
    const binding = oauth.generateRandomState(),
      verifier = oauth.generateRandomCodeVerifier()
    const challenge = await oauth.calculatePKCECodeChallenge(verifier)
    const url = new URL(meta.authorization_endpoint!)
    for (const [key, value] of Object.entries({
      response_type: 'code',
      client_id: cfg.clientId,
      redirect_uri: redirect,
      scope: 'openid',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      ...(user ? { prompt: 'login' } : {}),
    }))
      url.searchParams.set(key, value)
    const encrypted = await seal(
      conf.key,
      'oidc:' + digest,
      JSON.stringify({ nonce, verifier, issuer: cfg.issuer, client: cfg.clientId }),
    )
    db.run('DELETE FROM auth_states WHERE expires<=?', Date.now())
    db.run(
      'INSERT INTO auth_states VALUES (?,?,?,?,?,?,?)',
      digest,
      await sha(binding),
      user,
      'oidc',
      encrypted,
      Date.now() + 300000,
      input.mode,
    )
    reply.setCookie(cookie, binding, {
      ...sessions.options,
      sameSite: 'lax',
      secure: true,
      maxAge: 300,
    })
    return { url: url.href }
  })
  app.get(base + '/callback', async (req, reply) => {
    try {
      const params = new URL(req.url, conf.origin).searchParams,
        raw = params.get('state')
      if (!raw || raw.length > 200 || !req.cookies[cookie]) throw invalid()
      const digest = await sha(raw),
        binding = await sha(req.cookies[cookie]!),
        current = (await sessions.current(req)) ?? null
      const row = db.tx(() => {
        const row = db.one<Pending>(
          "SELECT * FROM auth_states WHERE digest=? AND provider='oidc'",
          digest,
        )
        if (
          !row ||
          row.expires <= Date.now() ||
          row.user !== current ||
          row.binding !== binding ||
          (row.user ? 'link' : 'login') !== row.purpose
        )
          throw invalid()
        db.run('DELETE FROM auth_states WHERE digest=?', digest)
        return row
      })
      reply.clearCookie(cookie, { ...sessions.options, sameSite: 'lax', secure: true })
      const stored = proof.parse(JSON.parse(await unseal(conf.key, 'oidc:' + digest, row.verifier)))
      if (stored.client !== cfg.clientId || stored.issuer !== cfg.issuer) throw invalid()
      const meta = await discover(),
        paramsOk = oauth.validateAuthResponse(meta, client, params, raw)
      const auth =
        meta.token_endpoint_auth_methods_supported?.includes('client_secret_basic') === false
          ? oauth.ClientSecretPost(cfg.clientSecret)
          : oauth.ClientSecretBasic(cfg.clientSecret)
      const response = await oauth.authorizationCodeGrantRequest(
        meta,
        client,
        auth,
        paramsOk,
        redirect,
        stored.verifier,
        options(),
      )
      const result = await oauth.processAuthorizationCodeResponse(meta, client, response, {
        expectedNonce: stored.nonce,
        requireIdToken: true,
      })
      await oauth.validateApplicationLevelSignature(meta, response, options())
      const claims = oauth.getValidatedIdTokenClaims(result)
      if (
        !claims ||
        claims.iss !== cfg.issuer ||
        claims.iat > Math.floor(Date.now() / 1000) + 30 ||
        !claims.sub ||
        claims.sub.length > 255 ||
        (claims.azp && claims.azp !== cfg.clientId)
      )
        throw invalid()
      let user = row.user
      if (user) {
        if (
          (await sessions.current(req)) !== user ||
          !db.one('SELECT id FROM users WHERE id=? AND password IS NOT NULL', user)
        )
          throw invalid()
        db.run('INSERT INTO oidc_identities VALUES (?,?,?,?)', user, claims.iss, claims.sub, Date.now())
      } else {
        user =
          db.one<{ user: string }>(
            'SELECT user FROM oidc_identities WHERE issuer=? AND subject=?',
            claims.iss,
            claims.sub,
          )?.user ?? null
        if (!user) throw invalid()
      }
      await sessions.open(req, reply, user)
      return reply.redirect(row.user ? '/?identityLinked=1' : '/?connected=server')
    } catch {
      return reply.redirect('/?connection_error=oidc')
    }
  })
}
