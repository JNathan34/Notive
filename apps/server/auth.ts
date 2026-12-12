import { argon2, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { login, first, changePassword } from './inputs.ts'
import { id, sha } from '../../packages/core/bytes.ts'
import { random, SessionCore } from './session-core.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Config } from './config.ts'

import { accountInfo, removeAccount, removal } from './accounts.ts'
import { invalid, api } from './protocol.ts'
export { random }
export { invalid, api }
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
export class Sessions extends SessionCore<Config> {
  register(app: FastifyInstance) {
    const { db, conf } = this
    const limits = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } }
    this.registerSessions(app)
    app.post(api + '/setup', limits, async (req, reply) => {
      const input = first.parse(req.body)
      if (!this.needsSetup() || !same(input.key, conf.setup)) throw invalid(403)
      const p = await passwordHash(input.password),
        user = id()
      db.tx(() => {
        if (!this.needsSetup()) throw invalid(403)
        db.run('INSERT INTO users VALUES (?,?,?,?)', user, input.username, p, Date.now())
      })
      await this.open(req, reply, user, p)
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
      await this.open(req, reply, row.id, row.password)
      return this.describe(row.id)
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
      await this.open(req, reply, user, p)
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
