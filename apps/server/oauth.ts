import * as oauth from 'oauth4webapi'
import { createHash } from 'node:crypto'
import type { ServiceRoutes, ServiceReply, ServiceRequest } from './service.ts'
import { z } from 'zod'
import { seal, unseal } from '../../packages/security/secrets.ts'
import { sha, id } from '../../packages/core/bytes.ts'
import { authorisedFetch, checked, type CloudAccount } from '../../packages/providers/cloud.ts'
import { DropboxAccount } from '../../packages/providers/dropbox.ts'
import { OneDriveAccount } from '../../packages/providers/onedrive.ts'
import { GoogleAccount } from '../../packages/providers/google.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Cloud } from '../../packages/types/index.ts'
import type { SessionCore } from './session-core.ts'
import { invalid, api } from './protocol.ts'

const scope: Record<Cloud, string> = {
  google: 'https://www.googleapis.com/auth/drive.file',
  dropbox: 'account_info.read files.metadata.read files.content.read files.content.write',
  onedrive: 'offline_access https://graph.microsoft.com/Files.ReadWrite.AppFolder',
}
const servers: Record<Cloud, oauth.AuthorizationServer> = {
  google: {
    issuer: 'https://accounts.google.com',
    authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    token_endpoint: 'https://oauth2.googleapis.com/token',
  },
  dropbox: {
    issuer: 'https://www.dropbox.com',
    authorization_endpoint: 'https://www.dropbox.com/oauth2/authorize',
    token_endpoint: 'https://api.dropboxapi.com/oauth2/token',
  },
  onedrive: {
    issuer: 'https://login.microsoftonline.com/common/v2.0',
    authorization_endpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token_endpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  },
}
const bindingCookie = 'folio-oauth-binding'
import { cloudKind, cloudFolder, consent } from './inputs.ts'
interface Encrypted {
  account: string
  encrypted: string
  user: string
}
interface Tokens {
  access: string
  refresh: string
  expires: number
}
interface State {
  purpose: 'vault' | 'backup'
  user: string | null
  binding: string
  provider: Cloud
  verifier: string
  expires: number
}
function tokens(r: oauth.TokenEndpointResponse, kind: Cloud, old?: string): Tokens {
  if (r.scope !== undefined) {
    const normalise = (s: string) =>
      kind === 'onedrive' ? s.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase() : s
    const granted = new Set(r.scope.trim().split(/\s+/).map(normalise))
    const needed = scope[kind]
      .split(' ')
      .map(normalise)
      .filter((s) => s !== 'offline_access')
    const allowed = new Set([
      ...needed,
      ...(kind === 'onedrive' ? ['offline_access', 'openid', 'profile', 'email'] : []),
    ])
    if (needed.some((s) => !granted.has(s)) || [...granted].some((s) => !allowed.has(s)))
      throw new RequestError(403, 'Reconnect with the required app file permissions only.')
  }
  if (r.expires_in !== undefined && (!Number.isFinite(r.expires_in) || r.expires_in <= 0))
    throw new RequestError(401, 'Provider returned an invalid session expiry. Reconnect your account.')
  if (!r.access_token || (!r.refresh_token && !old))
    throw new RequestError(401, 'No refresh token was issued. Reconnect and allow offline access.')
  return {
    access: r.access_token,
    refresh: r.refresh_token ?? old!,
    expires: Date.now() + 1000 * Math.min(r.expires_in ?? 3600, 86400),
  }
}
export async function identity(
  kind: Cloud,
  access: string,
  transport: typeof fetch = globalThis.fetch,
) {
  const send = authorisedFetch(kind, async () => access, transport)
  if (kind === 'dropbox') {
    const resp = await checked(
      await send('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'null',
      }),
    )
    return z.object({ account_id: z.string().min(1) }).parse(await resp.json()).account_id
  }
  if (kind === 'google') {
    const resp = await checked(
      await send('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {}),
    )
    return z.object({ user: z.object({ permissionId: z.string().min(1) }) }).parse(await resp.json())
      .user.permissionId
  }
  const resp = await checked(
    await send(
      'https://graph.microsoft.com/v1.0/me/drive/special/approot?$select=id,parentReference',
      {},
    ),
  )
  return z
    .object({ parentReference: z.object({ driveId: z.string().min(1) }) })
    .parse(await resp.json()).parentReference.driveId
}
// A hosted account with no password needs a stable way back to its server vaults.
// This lookup confers no access. It is checked only after a fresh provider identity proof.
const loginFingerprint = (kind: Cloud, account: string) =>
  createHash('sha256')
    .update(JSON.stringify(['hosted-login', kind, account]))
    .digest('hex')
export class Broker {
  sessions: SessionCore
  refreshing = new Map<string, Promise<string>>()
  private transport: typeof fetch
  constructor(sessions: SessionCore, transport: typeof fetch = globalThis.fetch) {
    this.sessions = sessions
    this.transport = (...args) => transport(...args)
  }
  private tokenOptions() {
    return { signal: AbortSignal.timeout(25000), [oauth.customFetch]: this.transport }
  }
  private params(kind: Cloud) {
    const cfg = this.sessions.conf.providers[kind]
    if (!cfg) throw new RequestError(503, 'Storage provider is not configured.')
    const server = servers[kind],
      client: oauth.Client = { client_id: cfg.clientId }
    const auth = oauth.ClientSecretPost(cfg.clientSecret)
    const redirect = this.sessions.conf.origin + api + '/cloud/' + kind + '/callback'
    return { server, client, auth, redirect }
  }
  private find(kind: Cloud, user: string) {
    return this.sessions.db.one<Encrypted>(
      'SELECT * FROM cloud WHERE provider=? AND user=?',
      kind,
      user,
    )
  }
  boundAccount(kind: Cloud, user: string, req: ServiceRequest) {
    const stored = this.find(kind, user)
    if (!stored) throw new RequestError(401, 'Reconnect your original storage account.')
    const supplied = req.headers['x-folio-account']
    if (!supplied)
      throw new RequestError(
        428,
        'Update the app before syncing. Pending edits are safe on this device.',
      )
    const digest = (value: string) => createHash('sha256').update(value).digest('hex')
    const link = req.headers['x-folio-link']
    if (
      supplied !== digest(kind + ':' + stored.account) ||
      (link !== undefined && link !== digest(user + ':' + kind + ':' + stored.account))
    )
      throw new RequestError(403, 'The signed-in account changed. Reconnect the original account.')
    return stored.account
  }
  // Check an existing encrypted record before the server accepts new writes.
  // A restored database paired with the wrong key must never appear healthy.
  async checkKey() {
    const { db, conf } = this.sessions
    const row = db.one<Encrypted & { provider: Cloud }>(
      'SELECT user,provider,account,encrypted FROM cloud LIMIT 1',
    )
    if (!row) return
    try {
      await unseal(conf.key, this.context(row.user, row.provider, row.account), row.encrypted)
    } catch {
      throw Object.assign(
        Error('Provider key verification failed. Restore matching state and configuration.'),
        { code: 'KEY_MISMATCH' },
      )
    }
  }
  private context(user: string, kind: Cloud, account: string) {
    return JSON.stringify(['cloud', user, kind, account])
  }
  private async begin(kind: Cloud, req: ServiceRequest, reply: ServiceReply) {
    const { db, conf } = this.sessions
    const user = await this.sessions.current(req)
    if (!user && !conf.hosted)
      throw new RequestError(
        401,
        'Sign in to your self-hosted server first, then connect cloud storage.',
      )
    const { server, client, redirect } = this.params(kind)
    const input = consent.parse(req.body)
    if (input.returnOrigin !== conf.origin)
      throw new RequestError(400, 'Connect cloud storage on the server’s own public origin.')
    if (input.purpose === 'backup' && !user) throw invalid()
    if (user && !input.renew) {
      const stored = this.find(kind, user)
      if (stored)
        return { account: stored.account, link: await sha(user + ':' + kind + ':' + stored.account) }
    }
    if (req.headers.origin && req.headers.origin !== conf.origin)
      throw new RequestError(403, 'Use the server’s own sign-in page to connect storage.')
    const state = oauth.generateRandomState(),
      verifier = oauth.generateRandomCodeVerifier(),
      binding = oauth.generateRandomState()
    const url = new URL(server.authorization_endpoint!)
    url.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirect,
      response_type: 'code',
      scope: scope[kind],
      state,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    }).toString()
    if (kind === 'google') {
      url.searchParams.set('access_type', 'offline')
      url.searchParams.set('prompt', 'consent')
    }
    // A browser may already have a personal Microsoft session when the user needs a work account.
    if (kind === 'onedrive') url.searchParams.set('prompt', 'select_account')
    if (kind === 'dropbox') url.searchParams.set('token_access_type', 'offline')
    const digest = await sha(state)
    db.run('DELETE FROM auth_states WHERE expires<=?', Date.now())
    db.run(
      'INSERT INTO auth_states VALUES (?,?,?,?,?,?,?)',
      digest,
      await sha(JSON.stringify([binding, req.cookies[this.sessions.cookie] ?? null])),
      user ?? null,
      kind,
      await seal(conf.key, digest, JSON.stringify([verifier, client.client_id, redirect])),
      Date.now() + 600000,
      input.purpose,
    )
    reply.setCookie(bindingCookie, binding, { ...this.sessions.options, sameSite: 'lax', maxAge: 600 })
    return { url: url.href }
  }
  private async finish(kind: Cloud, req: ServiceRequest, reply: ServiceReply) {
    const { db, conf } = this.sessions
    const { server, client, auth, redirect } = this.params(kind)
    const params = new URL(req.url, conf.origin).searchParams,
      state = params.get('state')
    if (!state || state.length > 200 || params.getAll('state').length !== 1) throw invalid(403)
    const refused = params.has('error')
    if (refused) {
      if (params.has('code') || params.getAll('error').length !== 1 || !params.get('error'))
        throw invalid(403)
    } else if (params.getAll('code').length !== 1) throw invalid(403)
    const digest = await sha(state)
    const row = db.one<State>('SELECT * FROM auth_states WHERE digest=?', digest)
    const binding = req.cookies[bindingCookie]
    if (
      !row ||
      !row.verifier ||
      row.expires <= Date.now() ||
      row.provider !== kind ||
      !binding ||
      row.binding !==
        (await sha(JSON.stringify([binding, req.cookies[this.sessions.cookie] ?? null]))) ||
      row.user !== ((await this.sessions.current(req)) ?? null)
    )
      throw invalid(403)
    db.tx(() => {
      if (
        !db.one(
          'SELECT digest FROM auth_states WHERE digest=? AND verifier=? AND expires>?',
          digest,
          row.verifier,
          Date.now(),
        )
      )
        throw invalid(403)
      // A refusal finishes only the matching browser's attempt. Never forward provider details.
      if (refused) db.run('DELETE FROM auth_states WHERE digest=?', digest)
      // Claim a code once, retaining a revocable marker until the exchange finishes.
      else db.run("UPDATE auth_states SET verifier='' WHERE digest=?", digest)
    })
    reply.clearCookie(bindingCookie, { ...this.sessions.options, sameSite: 'lax' })
    if (refused) return reply.redirect('/?connection_error=' + kind)
    const returned = oauth.validateAuthResponse(server, client, params, state)
    const [verifier, clientId, expectedRedirect] = z
      .tuple([z.string().min(43), z.string(), z.string()])
      .parse(JSON.parse(await unseal(conf.key, digest, row.verifier)))
    if (clientId !== client.client_id || expectedRedirect !== redirect) throw invalid(403)
    const response = await oauth.authorizationCodeGrantRequest(
      server,
      client,
      auth,
      returned,
      redirect,
      verifier,
      this.tokenOptions(),
    )
    const ts = await oauth.processAuthorizationCodeResponse(server, client, response)
    const owner = await identity(kind, ts.access_token, this.transport)
    const existing = db.one<Encrypted>(
      'SELECT * FROM cloud WHERE provider=? AND account=?',
      kind,
      owner,
    )
    const fingerprint = loginFingerprint(kind, owner)
    const recovery = () =>
      db.one<{ user: string }>('SELECT user FROM login_recovery WHERE fingerprint=?', fingerprint)?.user
    const recovered = recovery()
    const user = row.user ?? existing?.user ?? recovered ?? id()
    if (recovered && recovered !== user) throw invalid(403)
    const before = this.find(kind, user)
    if ((existing && existing.user !== user) || (before && before.account !== owner)) throw invalid(403)
    if (
      !row.user &&
      existing &&
      db.one('SELECT id FROM users WHERE id=? AND password IS NOT NULL', user)
    )
      throw invalid(403)
    const ctx = this.context(user, kind, owner)
    const old = existing
      ? (JSON.parse(await unseal(conf.key, ctx, existing.encrypted)) as Tokens)
      : undefined
    const encrypted = await seal(conf.key, ctx, JSON.stringify(tokens(ts, kind, old?.refresh)))
    if (row.user !== ((await this.sessions.current(req)) ?? null)) throw invalid(403)
    db.tx(() => {
      if (
        !db.one(
          "SELECT digest FROM auth_states WHERE digest=? AND verifier='' AND expires>?",
          digest,
          Date.now(),
        ) ||
        recovery() !== recovered ||
        this.find(kind, user)?.encrypted !== before?.encrypted ||
        db.one<Encrypted>('SELECT * FROM cloud WHERE provider=? AND account=?', kind, owner)?.user !==
          existing?.user
      )
        throw invalid(403)
      db.run('DELETE FROM auth_states WHERE digest=?', digest)
      if (recovered)
        db.run('DELETE FROM login_recovery WHERE fingerprint=? AND user=?', fingerprint, user)
      if (!existing && !row.user && !recovered)
        db.run('INSERT INTO users VALUES (?,?,NULL,?)', user, 'oauth-' + user, Date.now())
      db.run(
        'INSERT INTO cloud VALUES (?,?,?,?) ON CONFLICT(user,provider) DO UPDATE SET encrypted=excluded.encrypted WHERE account=excluded.account',
        user,
        kind,
        owner,
        encrypted,
      )
    })
    await this.sessions.open(req, reply, user)
    return reply.redirect(row.purpose === 'backup' ? '/?backupLinked=' + kind : '/?connected=' + kind)
  }
  async access(user: string, kind: Cloud, renew: boolean, expected: string) {
    const { conf, db } = this.sessions
    const row = this.find(kind, user)
    if (!row || row.account !== expected) throw new RequestError(401, 'Reconnect your storage account.')
    const ctx = this.context(user, kind, row.account)
    const existing = JSON.parse(await unseal(conf.key, ctx, row.encrypted)) as Tokens
    if (this.find(kind, user)?.encrypted !== row.encrypted) throw invalid()
    if (!renew && existing.expires > Date.now() + 90000) return existing.access
    const current = this.refreshing.get(ctx)
    if (current) return current
    const refresh = async () => {
      const { server, client, auth } = this.params(kind)
      try {
        const response = await oauth.refreshTokenGrantRequest(
          server,
          client,
          auth,
          existing.refresh,
          this.tokenOptions(),
        )
        if (response.status >= 500 || response.status === 429) await checked(response)
        const next = tokens(
          await oauth.processRefreshTokenResponse(server, client, response),
          kind,
          existing.refresh,
        )
        if ((await identity(kind, next.access, this.transport)) !== expected)
          throw new RequestError(
            403,
            'The provider returned a different account. Reconnect the original account.',
          )
        const encrypted = await seal(conf.key, ctx, JSON.stringify(next))
        db.run(
          'UPDATE cloud SET encrypted=? WHERE user=? AND provider=? AND encrypted=?',
          encrypted,
          user,
          kind,
          row.encrypted,
        )
        if (this.find(kind, user)?.encrypted !== encrypted) throw invalid()
        return next.access
      } catch (e) {
        if (e instanceof RequestError || e instanceof TypeError) throw e
        throw new RequestError(401, 'Storage access expired. Reconnect the original account.')
      } finally {
        this.refreshing.delete(ctx)
      }
    }
    const pending = refresh()
    this.refreshing.set(ctx, pending)
    return pending
  }
  account(kind: Cloud, user: string): CloudAccount {
    const row = this.find(kind, user)
    if (!row) throw new RequestError(401, 'Connect this storage account first.')
    const send = authorisedFetch(
      kind,
      (renew) => this.access(user, kind, renew, row.account),
      this.transport,
    )
    if (kind === 'dropbox') return new DropboxAccount(send, row.account)
    if (kind === 'google') return new GoogleAccount(send, row.account)
    return new OneDriveAccount(send, row.account)
  }
  async primary(kind: Cloud, user: string, root: string) {
    const row = this.find(kind, user)
    if (!row) throw invalid()
    if (
      this.sessions.db.one(
        'SELECT root FROM backup_targets WHERE account=? AND provider=? AND root=?',
        row.account,
        kind,
        root,
      )
    )
      throw new RequestError(403, 'This folder is reserved for backup archives.')
    return this.account(kind, user).open(root)
  }
  register(app: ServiceRoutes) {
    const prefix = api + '/cloud/:kind'
    const kind = (r: ServiceRequest) => z.object({ kind: cloudKind }).parse(r.params).kind
    app.post(
      prefix + '/authorize',
      { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
      async (req, reply) => this.begin(kind(req), req, reply),
    )
    app.get(prefix + '/callback', async (req, reply) => {
      const provider = kind(req)
      try {
        return await this.finish(provider, req, reply)
      } catch {
        return reply.redirect('/?connection_error=' + provider)
      }
    })
    app.post(prefix + '/disconnect', async (req) => {
      const user = await this.sessions.require(req)
      const db = this.sessions.db,
        provider = kind(req)
      const bound = this.boundAccount(provider, user, req)
      const signedOut = db.tx(() => {
        db.run(
          'UPDATE backup_targets SET enabled=0 WHERE provider=? AND vault IN (SELECT id FROM vaults WHERE owner=?)',
          provider,
          user,
        )
        db.run('DELETE FROM auth_states WHERE user=? AND provider=?', user, provider)
        db.run('DELETE FROM uploads WHERE user=? AND provider=?', user, provider)
        db.run('DELETE FROM cloud WHERE user=? AND provider=?', user, provider)
        if (
          this.sessions.hasIndependentLogin(user) ||
          db.one('SELECT user FROM cloud WHERE user=?', user)
        )
          return false
        db.run('INSERT INTO login_recovery VALUES (?,?)', loginFingerprint(provider, bound), user)
        db.run('DELETE FROM auth_states WHERE user=?', user)
        db.run('DELETE FROM sessions WHERE user=?', user)
        return true
      })
      return { ok: true, signedOut }
    })
    registerCloudRoots(app, async (req, provider) => {
      const user = await this.sessions.require(req)
      const owner = this.boundAccount(provider, user, req)
      return {
        client: this.account(provider, user),
        reserved: async () => {
          if (
            (await this.sessions.require(req)) !== user ||
            this.boundAccount(provider, user, req) !== owner
          )
            throw invalid(403)
          return new Set(
            this.sessions.db
              .all<{ root: string }>(
                'SELECT root FROM backup_targets WHERE provider=? AND account=?',
                provider,
                owner,
              )
              .map((r) => r.root),
          )
        },
      }
    })
  }
}

export function registerCloudRoots(
  app: ServiceRoutes,
  resolve: (
    req: ServiceRequest,
    provider: Cloud,
  ) => Promise<{ client: CloudAccount; reserved: () => Promise<Set<string>> }>,
) {
  const path = api + '/cloud/:kind/vaults'
  const provider = (r: ServiceRequest) => z.object({ kind: cloudKind }).parse(r.params).kind
  const backup = /^(?:Folio|Notive) Backups [a-f0-9-]{36}$/i
  app.get(path, async (req) => {
    const { client, reserved } = await resolve(req, provider(req))
    const roots = await client.roots()
    const blocked = await reserved()
    return { vaults: roots.filter((r) => !blocked.has(r.id) && !backup.test(r.name)) }
  })
  app.post(path, async (req) => {
    const { name } = cloudFolder.parse(req.body)
    if (backup.test(name)) throw new RequestError(400, 'Choose a different vault name.')
    const { client } = await resolve(req, provider(req))
    return client.create(name)
  })
}
