import { createHash, randomInt, randomBytes, timingSafeEqual } from 'node:crypto'
import type { ServiceRoutes, ServiceRequest } from './service.ts'
import type { Remote } from '../../packages/types/index.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { SessionCore, SessionSettings } from './session-core.ts'
import { api, invalid } from './protocol.ts'
import { deviceStart, deviceDetails, deviceApprove, devicePoll } from './inputs.ts'

export const nativeOrigins = new Set([
  'https://tauri.localhost',
  'https://notive.localhost',
  'capacitor://notive.localhost',
])
const random = () => randomBytes(32).toString('base64url')
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const deviceDigest = (origin: string, value: string) =>
  hash(JSON.stringify(['device', origin, value]))
const limited = { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } }
export type Pending = {
  provider: Remote | 'account'
  expectedUser?: string
  origin: string
  proof: string
  code: string
  expires: number
  attempts: number
  approval?: { user: string; session: string; account: string }
}
const failure = () =>
  new RequestError(410, 'This sign-in expired or was cancelled. Start again in the app.')
// Short-lived app authorization. The browser never receives the polling secret or the native token.
// The local server drops pending attempts on restart. Workers persist them with the same expiry.
// Established sessions live in the revocable session table.
export interface SignIns {
  get(ticket: string): Pending | undefined
  set(ticket: string, value: Pending): unknown
  delete(ticket: string): unknown
  readonly size: number
  sweep(): void
}
export function deviceRoutes(
  app: ServiceRoutes,
  sessions: SessionCore<SessionSettings>,
  persistent?: SignIns,
) {
  const { db, conf } = sessions
  const local = new Map<string, Pending>()
  const pending = persistent ?? local
  const base = api + '/auth/device'
  const read = (ticket: string) => {
    const row = pending.get(ticket)
    if (!row || row.expires <= Date.now()) {
      pending.delete(ticket)
      throw failure()
    }
    return row
  }
  const browser = (req: ServiceRequest) => {
    if (!conf.secure || req.headers.origin !== conf.origin || req.headers.authorization)
      throw invalid(403)
  }
  const native = (req: ServiceRequest) => {
    const origin = req.headers.origin
    if (!conf.secure || !origin || !nativeOrigins.has(origin)) throw invalid(403)
    return origin
  }
  const account = (provider: Pending['provider'], user: string) => {
    if (provider === 'account') return sessions.supportsProfiles() ? user : undefined
    if (provider === 'server')
      return db.one('SELECT id FROM users WHERE id=? AND password IS NOT NULL', user) ? user : undefined
    return db.one<{ account: string }>(
      'SELECT account FROM cloud WHERE user=? AND provider=?',
      user,
      provider,
    )?.account
  }
  app.post(base + '/start', limited, async (req) => {
    const origin = native(req)
    const { provider, expectedUser } = deviceStart.parse(req.body)
    if (sessions.needsSetup())
      throw new RequestError(403, 'Finish owner setup on the server before connecting a device.')
    if (
      provider === 'account'
        ? !sessions.supportsProfiles()
        : provider !== 'server' && !conf.providers[provider]
    )
      throw new RequestError(503, 'This storage connection is not available on this server.')
    if (persistent) persistent.sweep()
    else for (const [key, value] of local) if (value.expires <= Date.now()) local.delete(key)
    if (pending.size >= 512)
      throw new RequestError(429, 'Too many sign-ins in progress. Try again shortly.', 60000)
    const proof = random(),
      ticket = random(),
      code = String(randomInt(100000000)).padStart(8, '0'),
      expires = Date.now() + 600000
    pending.set(ticket, {
      provider,
      expectedUser,
      origin,
      proof: hash(proof),
      code: hash(code),
      expires,
      attempts: 0,
    })
    return { ticket, proof, code, expires }
  })
  app.post(base + '/details', async (req) => {
    browser(req)
    const { ticket } = deviceDetails.parse(req.body)
    const user = await sessions.current(req)
    const row = read(ticket)
    if (row.approval) throw failure()
    const local = user
      ? db.one<{ username: string }>(
          'SELECT username FROM users WHERE id=? AND password IS NOT NULL',
          user,
        )?.username
      : undefined
    return {
      provider: row.provider,
      // No identity details or existence checks about the account on the app.
      ...(row.expectedUser
        ? { requiresAccount: true, mismatch: !!user && row.expectedUser !== user }
        : {}),
      platform: row.origin.includes('tauri')
        ? 'Windows'
        : row.origin.startsWith('capacitor')
          ? 'iOS'
          : 'Android',
      signedIn: !!user,
      username:
        local ??
        (user && row.provider === 'account'
          ? (sessions.profileName(user) ?? 'Notive account')
          : undefined),
      storageAccount: user && row.provider !== 'server' ? account(row.provider, user) : undefined,
      linked: !!(user && account(row.provider, user)),
      hosted: conf.hosted,
      expires: row.expires,
    }
  })
  app.post(base + '/approve', limited, async (req) => {
    browser(req)
    const { ticket, code, provider } = deviceApprove.parse(req.body)
    const user = await sessions.require(req)
    const session = await sessions.digest(req)
    const row = read(ticket)
    if (
      row.approval ||
      row.provider !== provider ||
      !session ||
      (row.expectedUser && user !== row.expectedUser)
    )
      throw invalid(403)
    const bound = account(provider, user)
    if (!bound) throw new RequestError(403, 'Sign in to the requested storage account first.')
    if (!timingSafeEqual(Buffer.from(hash(code)), Buffer.from(row.code))) {
      if (++row.attempts >= 4) pending.delete(ticket)
      else pending.set(ticket, row)
      throw new RequestError(403, 'The code does not match. Check the code shown in your app.')
    }
    row.approval = { user, session, account: bound }
    pending.set(ticket, row)
    return { ok: true }
  })
  app.post(
    base + '/poll',
    { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } },
    async (req) => {
      const origin = native(req)
      const { ticket, proof, cancel } = devicePoll.parse(req.body)
      const row = read(ticket)
      if (origin !== row.origin || !timingSafeEqual(Buffer.from(hash(proof)), Buffer.from(row.proof)))
        throw invalid(403)
      if (cancel) {
        pending.delete(ticket)
        return { state: 'cancelled' }
      }
      if (!row.approval) return { state: 'pending' }
      pending.delete(ticket)
      const { user, session, account: expected } = row.approval
      const token = random()
      const expires = Date.now() + 12 * 3600000
      db.tx(() => {
        if (
          !db.one(
            'SELECT user FROM sessions WHERE user=? AND digest=? AND expires>?',
            user,
            session,
            Date.now(),
          ) ||
          (row.expectedUser && user !== row.expectedUser) ||
          account(row.provider, user) !== expected
        )
          throw invalid(403)
        db.run('DELETE FROM sessions WHERE expires<=?', Date.now())
        db.run('INSERT INTO sessions VALUES (?,?,?,?)', deviceDigest(origin, token), user, expires, 0)
      })
      return { state: 'approved', token, expires }
    },
  )
  app.addHook('onClose', async () => {
    local.clear()
  })
}
