import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { login, first, changePassword } from './inputs.ts'
import { id, sha } from '../../packages/core/bytes.ts'
import type { Registry } from '../../packages/storage/registry.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Config } from './config.ts'

import { accountInfo, removeAccount, removal } from './accounts.ts'
import { invalid, api } from './protocol.ts'
import { deviceDigest, nativeOrigins } from './device.ts'
export { invalid, api }
export const random = () => randomBytes(32).toString('base64url')
function same(a: string, b: string) {
  const first = Buffer.from(a),
    second = Buffer.from(b)
  return first.length === second.length && timingSafeEqual(first, second)
}
export async function passwordHash(value: string, salt = random()) {
  const hash = await new Promise<Buffer>((resolve, reject) => {
    argon2(
      'argon2id',
      { message: value, nonce: salt, parallelism: 1, memory: 32768, passes: 3, tagLength: 32 },
      (err, buf) => (err ? reject(err) : resolve(buf)),
    )
  })
  return 'argon2id-v1.' + salt + '.' + hash.toString('base64url')
}
export async function verifyPassword(value: string, encoded?: string | null) {
  const [algorithm, salt] = (encoded ?? '').split('.')
  const actual = await passwordHash(value, salt || random())
  return algorithm === 'argon2id-v1' && !!encoded && same(actual, encoded)
}
export class Sessions {
  db: Registry
  conf: Config
  cookie: string
  options: { httpOnly: true; path: string; secure: boolean; sameSite: 'lax' | 'none' }
  constructor(db: Registry, conf: Config) {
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
  needsSetup() {
    return !this.db.one('SELECT id FROM users WHERE password IS NOT NULL LIMIT 1')
  }
  async digest(req: FastifyRequest) {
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
    return sha(raw)
  }
  async current(req: FastifyRequest) {
    const digest = await this.digest(req)
    if (!digest) return
    return this.db.one<{ user: string }>(
      'SELECT user FROM sessions WHERE digest=? AND expires>?',
      digest,
      Date.now(),
    )?.user
  }
  async require(req: FastifyRequest) {
    const user = await this.current(req)
    if (!user) throw invalid()
    return user
  }
  async open(req: FastifyRequest, reply: FastifyReply, user: string) {
    const token = random(),
      digest = await sha(token),
      old = await sha(req.cookies[this.cookie] ?? '')
    this.db.tx(() => {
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
  register(app: FastifyInstance) {
    const { db, conf } = this
    const limits = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }
    app.get(api + '/setup', async (req) => this.describe(await this.current(req)))
    app.post(api + '/setup', limits, async (req, reply) => {
      const input = first.parse(req.body)
      if (!this.needsSetup() || !same(input.key, conf.setup)) throw invalid(403)
      const p = await passwordHash(input.password),
        user = id()
      db.tx(() => {
        if (!this.needsSetup()) throw invalid(403)
        db.run('INSERT INTO users VALUES (?,?,?,?)', user, input.username, p, Date.now())
      })
      await this.open(req, reply, user)
      return this.describe(user)
    })
    app.post(api + '/auth/login', limits, async (req, reply) => {
      const { username, password } = login.parse(req.body)
      const row = db.one<{ id: string; password: string }>(
        'SELECT id,password FROM users WHERE username=?',
        username,
      )
      if (!(await verifyPassword(password, row?.password)) || !row)
        throw new RequestError(401, 'Check your username and password.')
      await this.open(req, reply, row.id)
      return this.describe(row.id)
    })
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
    app.post(api + '/auth/password', limits, async (req, reply) => {
      const user = await this.require(req)
      const input = changePassword.parse(req.body)
      const row = db.one<{ password: string | null }>('SELECT password FROM users WHERE id=?', user)
      if (
        input.account !== user ||
        !row?.password ||
        !(await verifyPassword(input.password, row.password))
      )
        throw invalid(403)
      const p = await passwordHash(input.next),
        digest = await sha(req.cookies[this.cookie]!)
      db.tx(() => {
        accountInfo(db, user, digest)
        if (!db.one('SELECT id FROM users WHERE id=? AND password=?', user, row.password!))
          throw invalid(403)
        db.run('UPDATE users SET password=? WHERE id=?', p, user)
        db.run('DELETE FROM sessions WHERE user=?', user)
        db.run('DELETE FROM auth_states WHERE user=?', user)
      })
      await this.open(req, reply, user)
      return { ok: true }
    })
    app.post(api + '/auth/delete', limits, async (req, reply) => {
      const user = await this.require(req),
        input = removal.parse(req.body)
      const row = db.one<{ password: string | null }>('SELECT password FROM users WHERE id=?', user)
      if (
        !row ||
        input.account !== user ||
        (row.password && !(await verifyPassword(input.password ?? '', row.password)))
      )
        throw invalid(403)
      if (!row.password && input.successor) throw invalid(403)
      const successorHash = input.successor ? await passwordHash(input.successor.password) : undefined
      const result = removeAccount(
        db,
        user,
        await sha(req.cookies[this.cookie]!),
        input,
        row.password,
        successorHash,
      )
      reply.clearCookie(this.cookie, this.options)
      return result
    })
  }
}
