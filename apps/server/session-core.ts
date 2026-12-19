import { createHash, randomBytes } from 'node:crypto'
import type { Registry } from '../../packages/storage/registry.ts'
import type { Config } from './config.ts'
import { accountInfo } from './accounts.ts'
import { invalid, api } from './protocol.ts'
import { deviceDigest, nativeOrigins } from './device.ts'
import type { ServiceRequest, ServiceReply, ServiceRoutes } from './service.ts'

export const random = () => randomBytes(32).toString('base64url')
const cookieDigest = (value: string) => createHash('sha256').update(value).digest('hex')

export type SessionConfig = Pick<
  Config,
  'origin' | 'allowed' | 'providers' | 'key' | 'hosted' | 'secure' | 'oidc'
>
export type SessionSettings = Omit<SessionConfig, 'key'>
export class SessionCore<C extends SessionSettings = SessionConfig> {
  db: Registry
  conf: C
  cookie: string
  options: { httpOnly: true; path: string; secure: boolean; sameSite: 'lax' | 'none' }
  constructor(db: Registry, conf: C) {
    this.db = db
    this.conf = conf
    this.cookie = conf.secure ? '__Host-folio-session' : 'folio-local-session'
    this.options = {
      httpOnly: true,
      path: '/',
      secure: conf.secure,
      sameSite: conf.secure && conf.allowed.length > 1 ? 'none' : 'lax',
    }
  }
  supportsProfiles() {
    return false
  }
  hasIndependentLogin(user: string) {
    return !!this.db.one('SELECT id FROM users WHERE id=? AND password IS NOT NULL', user)
  }
  profileName(_user: string): string | undefined {
    return undefined
  }
  needsSetup() {
    return !this.db.one('SELECT id FROM users WHERE password IS NOT NULL LIMIT 1')
  }
  async digest(req: ServiceRequest) {
    const origin = req.headers.origin
    if (origin && nativeOrigins.has(origin)) {
      if (!this.conf.secure || req.cookies[this.cookie]) throw invalid(403)
      const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
      if (!token) return
      return deviceDigest(origin, token)
    }
    if (req.headers.authorization) throw invalid(403)
    const raw = req.cookies[this.cookie]
    if (!raw || raw.length > 100) return
    return cookieDigest(raw)
  }
  async current(req: ServiceRequest) {
    const digest = await this.digest(req)
    if (!digest) return
    return this.db.one<{ user: string }>(
      'SELECT user FROM sessions WHERE digest=? AND expires>?',
      digest,
      Date.now(),
    )?.user
  }
  async require(req: ServiceRequest) {
    const user = await this.current(req)
    if (!user) throw invalid()
    return user
  }
  async open(req: ServiceRequest, reply: ServiceReply, user: string, verifiedPassword?: string) {
    // Keep the last identity check and session write together, including for federated sign-in.
    const token = random(),
      digest = cookieDigest(token),
      old = cookieDigest(req.cookies[this.cookie] ?? '')
    this.db.tx(() => {
      // Password verification is asynchronous. Rotation can complete while a login is pending.
      if (
        verifiedPassword !== undefined &&
        !this.db.one('SELECT id FROM users WHERE id=? AND password=?', user, verifiedPassword)
      )
        throw invalid()
      this.db.run('DELETE FROM sessions WHERE digest=? OR expires<=?', old, Date.now())
      this.db.run(
        'INSERT INTO sessions VALUES (?,?,?,?)',
        digest,
        user,
        Date.now() + 12 * 3600000,
        Date.now(),
      )
    })
    reply.setCookie(this.cookie, token, { ...this.options, maxAge: 12 * 3600 })
  }
  describe(user?: string) {
    return {
      user,
      needsSetup: this.needsSetup(),
      available: Object.keys(this.conf.providers),
      linked: user
        ? [
            ...(this.db.one('SELECT id FROM users WHERE id=? AND password IS NOT NULL', user)
              ? ['server']
              : []),
            ...Object.keys(this.conf.providers).filter((kind) =>
              this.db.one('SELECT user FROM cloud WHERE user=? AND provider=?', user, kind),
            ),
          ]
        : [],
      hosted: this.conf.hosted,
      oidc:
        this.conf.oidc &&
        !!this.db.one('SELECT user FROM oidc_identities WHERE issuer=?', this.conf.oidc.issuer),
    }
  }

  registerSessions(app: ServiceRoutes) {
    const { db, conf } = this
    app.get(api + '/setup', async (req) => this.describe(await this.current(req)))
    app.post(api + '/auth/logout', async (req, reply) => {
      await this.require(req)
      db.run('DELETE FROM sessions WHERE digest=?', (await this.digest(req))!)
      reply.clearCookie(this.cookie, this.options)
      return { ok: true }
    })
    app.post(api + '/auth/revoke-all', async (req, reply) => {
      const user = await this.require(req)
      db.run('DELETE FROM sessions WHERE user=?', user)
      reply.clearCookie(this.cookie, this.options)
      return { ok: true }
    })
    app.get(api + '/auth/account', async (req) => {
      const user = await this.require(req)
      return {
        ...accountInfo(db, user, (await this.digest(req))!),
        oidc: conf.oidc?.issuer,
        linked: db.one<{ issuer: string }>('SELECT issuer FROM oidc_identities WHERE user=?', user)
          ?.issuer,
      }
    })
  }
}
