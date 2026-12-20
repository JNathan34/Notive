import { DurableObject } from 'cloudflare:workers'
import {
  SessionCore,
  type SessionConfig,
  type SessionSettings,
} from '../../apps/server/session-core.ts'
import { setupProfiles, profileRoutes } from './passkeys.ts'
import { deviceRoutes } from '../../apps/server/device.ts'
import { Broker } from '../../apps/server/oauth.ts'
import { api, invalid } from '../../apps/server/protocol.ts'
import { removeAccount, removal } from '../../apps/server/accounts.ts'
import { id } from '../../packages/core/bytes.ts'
import { credentialKey, seal, unseal } from '../../packages/security/secrets.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Cloud } from '../../packages/types/index.ts'
import type { Registry } from '../../packages/storage/registry.ts'
import { DeviceSignIns, registry, schedule } from './sqlite.ts'
import { Router, requestHead, failure, limit } from './http.ts'

export interface Grant {
  provider: Cloud
  user: string
  account: string
  session: string
  channel: string
}

class CloudSessions<C extends SessionSettings> extends SessionCore<C> {
  override supportsProfiles() {
    return true
  }
  override hasIndependentLogin(user: string) {
    return (
      super.hasIndependentLogin(user) ||
      !!this.db.one('SELECT 1 FROM passkeys WHERE user=? LIMIT 1', user)
    )
  }
  override profileName(user: string) {
    return this.db.one<{ name: string }>('SELECT name FROM profiles WHERE user=?', user)?.name
  }
  override needsSetup() {
    return false
  }
  override describe(user?: string) {
    return { ...super.describe(user), cloudOnly: true, maxFileBytes: limit }
  }
}

function registrations(env: Env) {
  const providers: SessionConfig['providers'] = {}
  for (const kind of ['google', 'dropbox', 'onedrive'] as const) {
    const prefix = kind.toUpperCase()
    const clientId: unknown = Reflect.get(env, prefix + '_CLIENT_ID')
    const clientSecret: unknown = Reflect.get(env, prefix + '_CLIENT_SECRET')
    if (!clientId && !clientSecret) continue
    if (
      typeof clientId !== 'string' ||
      typeof clientSecret !== 'string' ||
      !clientId.trim() ||
      !clientSecret.trim()
    )
      throw Error('Incomplete provider registration')
    providers[kind] = { clientId, clientSecret }
  }
  return providers
}

// The sign-in directory belongs to one OAuth issuer origin. It is the only
// writer of provider/account uniqueness, recovery mappings and session state.
// No user file, external transfer URL or provider file body passes through it.
export class Authority extends DurableObject<Env> {
  private db: Registry
  private sessions!: CloudSessions<SessionSettings>
  private broker?: Broker
  private pending: DeviceSignIns
  private router = new Router()
  private ready = false

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.db = registry(ctx.storage)
    setupProfiles(this.db)
    this.pending = new DeviceSignIns(ctx.storage.sql)
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS active_links (user TEXT,provider TEXT,channel TEXT NOT NULL UNIQUE,PRIMARY KEY(user,provider),FOREIGN KEY(user,provider) REFERENCES cloud(user,provider) ON DELETE CASCADE);' +
        'CREATE TABLE IF NOT EXISTS purge_queue (channel TEXT PRIMARY KEY);' +
        'CREATE TRIGGER IF NOT EXISTS revoke_channel AFTER DELETE ON active_links BEGIN INSERT OR IGNORE INTO purge_queue VALUES (OLD.channel); END;' +
        'CREATE TABLE IF NOT EXISTS key_check (singleton INTEGER PRIMARY KEY, envelope TEXT NOT NULL)',
    )
    ctx.blockConcurrencyWhile(async () => {
      try {
        const origin = env.PUBLIC_ORIGIN
        const mode: unknown = Reflect.get(env, 'ACCOUNT_ONLY')
        const staging = mode === 'prepare-connections'
        // Cloudflare creates a new version on each dashboard edit. For explicit
        // pre-activation only, never read even a partial registration. A separate
        // broker release is required after the operator finishes entering secrets.
        const providers = staging ? {} : registrations(env)
        const check = this.db.one<{ envelope: string }>(
          'SELECT envelope FROM key_check WHERE singleton=1',
        )
        const settings = { origin, allowed: [origin], providers, secure: true, hosted: true }
        if (
          !staging &&
          mode !== undefined &&
          mode !== 'true' &&
          mode !== 'false' &&
          mode !== 'prepare-key'
        )
          return
        if (mode === 'true' || mode === 'prepare-key' || staging) {
          // A passkey-only directory must never accept or wrap provider credentials.
          // Once a broker has been provisioned this mode cannot replace it.
          if (
            check ||
            // Dashboard key entry creates a deployment. Ignore the key in this
            // explicit pre-activation mode and never open a previously keyed DB.
            (mode === 'true' && env.TOKEN_KEY) ||
            Object.keys(providers).length ||
            this.db.one('SELECT 1 FROM cloud LIMIT 1') ||
            String(env.ACCESS_MODE) !== 'public'
          )
            return
          this.sessions = new CloudSessions(this.db, settings)
        } else {
          const key = await credentialKey(env.TOKEN_KEY)
          const context = 'notive-service-v1:' + origin
          if (check && (await unseal(key, context, check.envelope)) !== 'ok') return
          const sessions = new CloudSessions(this.db, { ...settings, key })
          this.sessions = sessions
          this.broker = new Broker(sessions)
          await this.broker.checkKey()
          if (!check) this.db.run('INSERT INTO key_check VALUES (1,?)', await seal(key, context, 'ok'))
        }
        this.register()
        this.ready = true
      } catch {
        console.error({ event: 'authority_setup_failed' })
      }
    })
  }
  private register() {
    const sessions = this.sessions
    sessions.registerSessions(this.router)
    profileRoutes(this.router, sessions)
    this.broker?.register(this.router)
    deviceRoutes(this.router, sessions, this.pending)
    this.router.post(api + '/auth/delete', async (req, reply) => {
      const user = await sessions.require(req)
      const digest = await sessions.digest(req)
      const input = removal.parse(req.body)
      if (!digest || input.successor || input.password) throw invalid(403)
      const result = removeAccount(this.db, user, digest, input, null)
      reply.clearCookie(sessions.cookie, sessions.options)
      return result
    })
  }
  async healthy() {
    return this.ready && !!this.db.one('SELECT 1')
  }
  private next() {
    const next = this.db.one<{ deadline: number | null }>(
      'SELECT min(t) AS deadline FROM (SELECT min(expires) AS t FROM auth_states UNION ALL SELECT min(expires) FROM device_auth UNION ALL SELECT min(expires) FROM passkey_flows UNION ALL SELECT min(expires) FROM sessions)',
    )?.deadline
    return this.db.one('SELECT 1 FROM purge_queue LIMIT 1') ? Date.now() + 1000 : (next ?? null)
  }
  private async cleanup() {
    this.pending.sweep()
    this.db.run('DELETE FROM passkey_flows WHERE expires<=?', Date.now())
    this.db.run('DELETE FROM sessions WHERE expires<=?', Date.now())
    this.db.run('DELETE FROM auth_states WHERE expires<=?', Date.now())
    const batch = this.db.all<{ channel: string }>('SELECT channel FROM purge_queue LIMIT 8')
    for (const { channel } of batch) {
      // Disconnect destroys the link before any async cleanup. An unavailable
      // workspace is inaccessible immediately and retried by the alarm.
      await this.env.WORKSPACE.getByName(channel).purge()
      this.db.run('DELETE FROM purge_queue WHERE channel=?', channel)
    }
  }
  override async alarm() {
    await this.cleanup()
    await schedule(this.ctx.storage, this.next())
  }
  async handle(request: Request): Promise<Response> {
    if (!this.ready) return failure(null)
    try {
      const path = new URL(request.url).pathname
      // The data plane is always routed through a scoped workspace.
      if (path.includes('/vaults')) throw invalid(403)
      return await this.router.run(request, (body) => {
        if (!body || typeof body !== 'object') return
        if (
          ('provider' in body && body.provider === 'server') ||
          ('purpose' in body && body.purpose === 'backup')
        )
          throw invalid(403)
      })
    } catch (e) {
      return failure(e)
    } finally {
      if (request.method !== 'GET' || request.url.includes('/callback'))
        await schedule(this.ctx.storage, this.next())
    }
  }

  // The edge sends only the browser/native proof and account assertion here.
  // No method in the public HTTP router returns a grant or a provider token.
  async grant(proof: Request, provider: Cloud): Promise<Grant | Response> {
    if (!this.ready) return failure(null)
    try {
      const req = requestHead(proof)
      const session = await this.sessions.digest(req)
      if (!session) throw invalid()
      const user = this.db.one<{ user: string }>(
        'SELECT user FROM sessions WHERE digest=? AND expires>?',
        session,
        Date.now(),
      )?.user
      if (!user) throw invalid()
      if (!this.broker || !this.sessions.conf.providers[provider]) throw invalid(403)
      const account = this.broker.boundAccount(provider, user, req)
      const find = () =>
        this.db.one<{ channel: string }>(
          'SELECT channel FROM active_links WHERE user=? AND provider=?',
          user,
          provider,
        )
      let channel = find()?.channel
      if (!channel) {
        channel = id()
        this.db.run('INSERT INTO active_links VALUES (?,?,?)', user, provider, channel)
      }
      return { user, provider, account, session, channel }
    } catch (e) {
      return failure(e)
    }
  }
  private validate(g: Grant) {
    if (
      !this.ready ||
      !this.sessions.conf.providers[g.provider] ||
      !this.db.one(
        'SELECT 1 FROM sessions s JOIN active_links a ON s.user=a.user JOIN cloud c ON c.user=a.user AND c.provider=a.provider WHERE s.digest=? AND s.user=? AND s.expires>? AND a.provider=? AND a.channel=? AND c.account=?',
        g.session,
        g.user,
        Date.now(),
        g.provider,
        g.channel,
        g.account,
      )
    )
      throw invalid()
  }

  async check(grant: Grant) {
    try {
      this.validate(grant)
      return true
    } catch {
      return false
    }
  }
  async credential(g: Grant, renew: boolean) {
    try {
      this.validate(g)
      if (!this.broker) throw invalid(403)
      const token = await this.broker.access(g.user, g.provider, renew, g.account)
      this.validate(g)
      return { ok: true as const, token }
    } catch (e) {
      const r =
        e instanceof RequestError
          ? e
          : new RequestError(503, 'Could not renew storage access. Retry later.')
      return { ok: false as const, status: r.status, message: r.message, retryMs: r.retryMs }
    }
  }
}
