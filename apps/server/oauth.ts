import * as oauth from 'oauth4webapi'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type {} from '@fastify/cookie'
import { z } from 'zod'
import { seal, unseal } from '../../packages/security/secrets.ts'
import { sha, id } from '../../packages/core/bytes.ts'
import { authorisedFetch, checked, type CloudAccount } from '../../packages/providers/cloud.ts'
import { DropboxAccount } from '../../packages/providers/dropbox.ts'
import { OneDriveAccount } from '../../packages/providers/onedrive.ts'
import { GoogleAccount } from '../../packages/providers/google.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Cloud } from '../../packages/types/index.ts'
import type { Sessions } from './auth.ts'
import { invalid, api } from './protocol.ts'

const scope: Record<Cloud, string> = {
  google: 'https://www.googleapis.com/auth/drive.file',
  dropbox:
    'account_info.read files.metadata.read files.metadata.write files.content.read files.content.write',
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
export const cloudKind = z.enum(['google', 'onedrive', 'dropbox'])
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
  const granted = (r.scope ?? '').split(/\s+/)
  if (kind === 'google' && granted.some((s) => /\/auth\/drive(?:$|\.)/.test(s) && s !== scope.google))
    throw new RequestError(403, 'Remove the broader Drive grant and reconnect with file access only.')
  if (
    kind === 'onedrive' &&
    granted.some(
      (s) => /(?:^|\/)(?:files|sites)\./i.test(s) && !/(?:^|\/)files\.readwrite\.appfolder$/i.test(s),
    )
  )
    throw new RequestError(403, 'Reconnect with AppFolder permission only.')
  if (!r.access_token || (!r.refresh_token && !old))
    throw new RequestError(401, 'No refresh token was issued. Reconnect and allow offline access.')
  return {
    access: r.access_token,
    refresh: r.refresh_token ?? old!,
    expires: Date.now() + 1000 * (r.expires_in ?? 3600),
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
export class Broker {
  sessions: Sessions
  refreshing = new Map<string, Promise<string>>()
  private transport: typeof fetch
  constructor(sessions: Sessions, transport: typeof fetch = globalThis.fetch) {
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
  private context(user: string, kind: Cloud, account: string) {
    return JSON.stringify(['cloud', user, kind, account])
  }
  private async begin(kind: Cloud, req: FastifyRequest, reply: FastifyReply) {
    const { db, conf } = this.sessions
    const user = await this.sessions.current(req)
    if (!user && !conf.hosted)
      throw new RequestError(
        401,
        'Sign in to your self-hosted server first, then connect cloud storage.',
      )
    const { server, client, redirect } = this.params(kind)
    const input = z
      .strictObject({
        returnOrigin: z.string(),
        renew: z.boolean().optional(),
        purpose: z.enum(['vault', 'backup']).default('vault'),
      })
      .parse(req.body)
    if (input.returnOrigin !== conf.origin)
      throw new RequestError(400, 'Connect cloud storage on the server’s own public origin.')
    if (input.purpose === 'backup' && !user) throw invalid()
    if (user && !input.renew) {
      const stored = this.find(kind, user)
      if (stored)
        return { account: stored.account, link: await sha(user + ':' + kind + ':' + stored.account) }
    }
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
    if (kind === 'dropbox') url.searchParams.set('token_access_type', 'offline')
    const digest = await sha(state)
    db.run('DELETE FROM auth_states WHERE expires<=?', Date.now())
    db.run(
      'INSERT INTO auth_states VALUES (?,?,?,?,?,?,?)',
      digest,
      await sha(binding),
      user ?? null,
      kind,
      await seal(conf.key, digest, verifier),
      Date.now() + 600000,
      input.purpose,
    )
    reply.setCookie(bindingCookie, binding, { ...this.sessions.options, sameSite: 'lax', maxAge: 600 })
    return { url: url.href }
  }
  private async finish(kind: Cloud, req: FastifyRequest, reply: FastifyReply) {
    const { db, conf } = this.sessions
    const { server, client, auth, redirect } = this.params(kind)
    const params = new URL(req.url, conf.origin).searchParams,
      state = params.get('state')
    if (!state || state.length > 200) throw invalid(403)
    const digest = await sha(state)
    const row = db.one<State>('SELECT * FROM auth_states WHERE digest=?', digest)
    const binding = req.cookies[bindingCookie]
    if (
      !row ||
      row.expires < Date.now() ||
      row.provider !== kind ||
      !binding ||
      row.binding !== (await sha(binding)) ||
      row.user !== ((await this.sessions.current(req)) ?? null)
    )
      throw invalid(403)
    db.tx(() => {
      if (!db.one('SELECT digest FROM auth_states WHERE digest=?', digest)) throw invalid(403)
      db.run('DELETE FROM auth_states WHERE digest=?', digest)
    })
    reply.clearCookie(bindingCookie, { ...this.sessions.options, sameSite: 'lax' })
    const returned = oauth.validateAuthResponse(server, client, params, state)
    const response = await oauth.authorizationCodeGrantRequest(
      server,
      client,
      auth,
      returned,
      redirect,
      await unseal(conf.key, digest, row.verifier),
      this.tokenOptions(),
    )
    const ts = await oauth.processAuthorizationCodeResponse(server, client, response)
    const owner = await identity(kind, ts.access_token, this.transport)
    const existing = db.one<Encrypted>(
      'SELECT * FROM cloud WHERE provider=? AND account=?',
      kind,
      owner,
    )
    const user = row.user ?? existing?.user ?? id()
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
    db.tx(() => {
      if (!existing && !row.user)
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
  private async access(user: string, kind: Cloud, renew: boolean, expected: string) {
    const { conf, db } = this.sessions
    const row = this.find(kind, user)
    if (!row || row.account !== expected) throw new RequestError(401, 'Reconnect your storage account.')
    const ctx = this.context(user, kind, row.account)
    const existing = JSON.parse(await unseal(conf.key, ctx, row.encrypted)) as Tokens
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
  register(app: FastifyInstance) {
    const prefix = api + '/cloud/:kind'
    const kind = (r: FastifyRequest) => z.object({ kind: cloudKind }).parse(r.params).kind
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
      db.tx(() => {
        db.run(
          'UPDATE backup_targets SET enabled=0 WHERE provider=? AND vault IN (SELECT id FROM vaults WHERE owner=?)',
          provider,
          user,
        )
        db.run('DELETE FROM auth_states WHERE user=? AND provider=?', user, provider)
        db.run('DELETE FROM uploads WHERE user=? AND provider=?', user, provider)
        db.run('DELETE FROM cloud WHERE user=? AND provider=?', user, provider)
      })
      return { ok: true }
    })
    app.get(prefix + '/vaults', async (req) => {
      const user = await this.sessions.require(req),
        provider = kind(req)
      const roots = await this.account(provider, user).roots()
      const reserved = new Set(
        this.sessions.db
          .all<{ root: string }>(
            'SELECT root FROM backup_targets WHERE provider=? AND account=?',
            provider,
            this.find(provider, user)?.account ?? '',
          )
          .map((r) => r.root),
      )
      return {
        vaults: roots.filter(
          (root) => !reserved.has(root.id) && !/^Folio Backups [a-f0-9-]{36}$/i.test(root.name),
        ),
      }
    })
    app.post(prefix + '/vaults', async (req) => {
      const { name } = z.strictObject({ name: z.string().min(1).max(180) }).parse(req.body)
      if (/^Folio Backups [a-f0-9-]{36}$/i.test(name))
        throw new RequestError(400, 'Choose a different vault name.')
      return this.account(kind(req), await this.sessions.require(req)).create(name)
    })
  }
}
