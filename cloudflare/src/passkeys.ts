// Public-key accounts for the hosted site. A passkey authenticates an account,
// not consent to read any storage provider. No passwords or biometric data.
import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server'
import { z } from 'zod'
import { random, type SessionCore, type SessionSettings } from '../../apps/server/session-core.ts'
import { api, invalid } from '../../apps/server/protocol.ts'
import type { ServiceRequest, ServiceRoutes } from '../../apps/server/service.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { id } from '../../packages/core/bytes.ts'
import type { Registry } from '../../packages/storage/registry.ts'

const binding = '__Host-notive-passkey'
const ttl = 5 * 60 * 1000
const cap = 8
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const recoveryHash = (code: string) => hash('notive-recovery-v1:' + code)
const fail = () =>
  new RequestError(
    403,
    'Sign-in could not be verified. Start again with your own passkey or recovery code.',
  )
const recent = () => new RequestError(403, 'Sign in again before changing your account security.')
const name = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._’'-]*$/u)
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const binary = z
  .string()
  .min(1)
  .max(32768)
  .regex(/^[A-Za-z0-9_-]+$/)
const start = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), name }),
  z.strictObject({ action: z.literal('login') }),
  z.strictObject({ action: z.literal('add'), account: z.uuid() }),
  z.strictObject({ action: z.literal('recover'), code: opaque }),
])
const baseFields = {
  id: binary.max(1400),
  rawId: binary.max(1400),
  type: z.literal('public-key'),
  clientExtensionResults: z.strictObject({}),
}
const register = z.strictObject({
  ...baseFields,
  response: z.strictObject({
    clientDataJSON: binary.max(8192),
    attestationObject: binary,
  }),
})
const assertLogin = z.strictObject({
  ...baseFields,
  response: z.strictObject({
    clientDataJSON: binary.max(8192),
    authenticatorData: binary.max(4096),
    signature: binary.max(2048),
    userHandle: binary.max(128),
  }),
})
const envelope = z.strictObject({ flow: opaque, credential: z.unknown() })
type Stored = {
  user: string
  key_id: string
  public_key: string
  counter: number
  ref: string
}
type Flow = {
  action: z.infer<typeof start>['action']
  challenge: string
  user: string
  session: string
  name: string
  recovery: string
  expires: number
}

export function setupProfiles(db: Registry) {
  db.sql.exec(
    'CREATE TABLE IF NOT EXISTS profiles (user TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,recovery TEXT UNIQUE);' +
      'CREATE TABLE IF NOT EXISTS passkeys (key_id TEXT PRIMARY KEY,ref TEXT NOT NULL UNIQUE,user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,public_key TEXT NOT NULL,counter INTEGER NOT NULL,created INTEGER NOT NULL,last_used INTEGER);' +
      'CREATE INDEX IF NOT EXISTS user_keys ON passkeys(user);' +
      'CREATE TABLE IF NOT EXISTS passkey_flows (digest TEXT PRIMARY KEY,action TEXT NOT NULL,challenge TEXT NOT NULL,user TEXT NOT NULL,session TEXT NOT NULL,name TEXT NOT NULL,recovery TEXT NOT NULL,expires INTEGER NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS expired_flows ON passkey_flows(expires);' +
      'CREATE INDEX IF NOT EXISTS user_flows ON passkey_flows(user);' +
      'CREATE TRIGGER IF NOT EXISTS clear_flows AFTER DELETE ON users BEGIN DELETE FROM passkey_flows WHERE user=OLD.id; END;',
  )
}

export function profileRoutes(router: ServiceRoutes, sessions: SessionCore<SessionSettings>) {
  const { conf, db } = sessions
  const rpID = new URL(conf.origin).hostname
  const prefix = api + '/auth'
  const browser = (req: ServiceRequest) => {
    if (!conf.secure || req.headers.origin !== conf.origin || req.headers.authorization)
      throw invalid(403)
  }
  const hasAccount = (user: string) => !!db.one('SELECT 1 FROM users WHERE id=?', user)
  const sessionFor = (req: ServiceRequest) => hash(req.cookies[sessions.cookie] ?? '')
  const fresh = (session: string, user: string) => {
    if (
      !db.one(
        'SELECT 1 FROM sessions WHERE digest=? AND user=? AND authenticated>? AND expires>?',
        session,
        user,
        Date.now() - ttl,
        Date.now(),
      )
    )
      throw recent()
  }
  const keys = (user: string) =>
    db.all<{ key_id: string }>('SELECT key_id FROM passkeys WHERE user=?', user)
  const recoverable = (digest: string) =>
    db.one<{ user: string; name: string }>('SELECT user,name FROM profiles WHERE recovery=?', digest)
  const stored = (key: string) => db.one<Stored>('SELECT * FROM passkeys WHERE key_id=?', key)
  const digest = (flow: string, cookie: string, session: string) =>
    hash(JSON.stringify(['notive-passkey-v1', conf.origin, flow, cookie, session]))
  const profile = (user: string) =>
    db.one<{ name: string; recovery: string | null }>(
      'SELECT name,recovery FROM profiles WHERE user=?',
      user,
    )
  const secretOptions = { ...sessions.options, sameSite: 'lax' as const, maxAge: ttl / 1000 }
  router.get(prefix + '/profile', async (req) => {
    const user = await sessions.current(req)
    if (!user) return { signedIn: false }
    const session = await sessions.digest(req)
    const active = db.one<{ authenticated: number }>(
      'SELECT authenticated FROM sessions WHERE digest=? AND user=? AND expires>?',
      session ?? '',
      user,
      Date.now(),
    )
    if (!active) throw invalid()
    const record = profile(user)
    return {
      signedIn: true,
      account: user,
      name: record?.name ?? 'Notive account',
      recovery: !!record?.recovery,
      freshUntil: active.authenticated + ttl,
      passkeys: db.all<{ ref: string; created: number; lastUsed: number | null }>(
        'SELECT ref,created,last_used AS lastUsed FROM passkeys WHERE user=? ORDER BY created',
        user,
      ),
      devices: db.one<{ n: number }>(
        'SELECT count(*) AS n FROM sessions WHERE user=? AND expires>?',
        user,
        Date.now(),
      )?.n,
      providers: db
        .all<{ provider: string; account: string }>(
          'SELECT provider,account FROM cloud WHERE user=? ORDER BY provider',
          user,
        )
        .map((row) => ({ ...row, link: hash(user + ':' + row.provider + ':' + row.account) })),
      available: Object.keys(conf.providers),
    }
  })
  router.post(prefix + '/passkey/start', async (req, reply) => {
    browser(req)
    const input = start.parse(req.body)
    const current = await sessions.current(req)
    if (input.action === 'add') {
      if (!current || current !== input.account) throw invalid(403)
      fresh(sessionFor(req), current)
      if (keys(current).length >= cap)
        throw new RequestError(409, 'Remove a passkey before adding another.')
    } else if (current) throw new RequestError(409, 'Sign out before opening a different account.')
    const recovery = input.action === 'recover' ? recoveryHash(input.code) : ''
    const previous = recovery ? recoverable(recovery) : undefined
    if (recovery && !previous) throw fail()
    const user = current ?? previous?.user ?? (input.action === 'create' ? id() : '')
    const display =
      input.action === 'create'
        ? input.name
        : (previous?.name ?? (current ? profile(current)?.name : undefined) ?? 'Notive account')
    const options =
      input.action === 'login'
        ? await generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: 120000 })
        : await generateRegistrationOptions({
            rpID,
            rpName: 'Notive',
            userID: new TextEncoder().encode(user),
            userName: display + ' · ' + user.slice(0, 8),
            userDisplayName: display,
            timeout: 120000,
            attestationType: 'none',
            supportedAlgorithmIDs: [-7, -257],
            authenticatorSelection: {
              residentKey: 'required',
              requireResidentKey: true,
              userVerification: 'required',
            },
            excludeCredentials: current ? keys(current).map((k) => ({ id: k.key_id })) : [],
          })
    const cookie = random(),
      flow = random(),
      session = sessionFor(req)
    db.tx(() => {
      db.run('DELETE FROM passkey_flows WHERE expires<=?', Date.now())
      if (db.one<{ n: number }>('SELECT count(*) AS n FROM passkey_flows')!.n >= 512)
        throw new RequestError(429, 'Too many sign-in attempts. Try again in a few minutes.', 60000)
      db.run(
        'INSERT INTO passkey_flows VALUES (?,?,?,?,?,?,?,?)',
        digest(flow, cookie, session),
        input.action,
        options.challenge,
        user,
        session,
        display,
        recovery,
        Date.now() + ttl,
      )
    })
    reply.setCookie(binding, cookie, secretOptions)
    return { flow, options }
  })
  router.post(prefix + '/passkey/finish', async (req, reply) => {
    browser(req)
    const input = envelope.parse(req.body)
    const cookie = req.cookies[binding]
    if (!cookie || !opaque.safeParse(cookie).success) throw fail()
    const session = sessionFor(req)
    const key = digest(input.flow, cookie, session)
    const row = db.tx(() => {
      const state = db.one<Flow>('SELECT * FROM passkey_flows WHERE digest=?', key)
      if (!state || state.expires <= Date.now() || state.session !== session) throw fail()
      db.run('DELETE FROM passkey_flows WHERE digest=?', key)
      return state
    })
    reply.clearCookie(binding, secretOptions)
    const expected = {
      expectedOrigin: conf.origin,
      expectedRPID: rpID,
      expectedChallenge: row.challenge,
      requireUserVerification: true,
    }
    let user = row.user
    try {
      const validate = (c: { id: string; rawId: string; response: { clientDataJSON: string } }) => {
        if (c.id !== c.rawId || Buffer.from(c.id, 'base64url').toString('base64url') !== c.id)
          throw fail()
        const data = JSON.parse(Buffer.from(c.response.clientDataJSON, 'base64url').toString('utf8'))
        if (data?.crossOrigin || data?.topOrigin !== undefined) throw fail()
      }
      if (row.action === 'login') {
        const response = assertLogin.parse(input.credential)
        validate(response)
        const credential = stored(response.id)
        if (
          !credential ||
          response.response.userHandle !== Buffer.from(credential.user).toString('base64url')
        )
          throw fail()
        const verified = await verifyAuthenticationResponse({
          ...expected,
          response,
          credential: {
            id: credential.key_id,
            publicKey: new Uint8Array(Buffer.from(credential.public_key, 'base64url')),
            counter: credential.counter,
          },
        })
        if (!verified.verified || !verified.authenticationInfo.userVerified) throw fail()
        user = credential.user
        db.tx(() => {
          const latest = stored(response.id)
          if (
            !latest ||
            latest.ref !== credential.ref ||
            latest.user !== user ||
            latest.counter !== credential.counter ||
            row.expires <= Date.now()
          )
            throw fail()
          db.run(
            'UPDATE passkeys SET counter=?,last_used=? WHERE key_id=?',
            verified.authenticationInfo.newCounter,
            Date.now(),
            response.id,
          )
        })
      } else {
        const response = register.parse(input.credential)
        validate(response)
        const verified = await verifyRegistrationResponse({
          ...expected,
          response,
          requireUserPresence: true,
          supportedAlgorithmIDs: [-7, -257],
        })
        if (!verified.verified || !verified.registrationInfo.userVerified) throw fail()
        const { credential } = verified.registrationInfo
        if (credential.id !== response.id) throw fail()
        db.tx(() => {
          if (row.expires <= Date.now() || stored(credential.id)) throw fail()
          if (row.action === 'add') {
            fresh(session, user)
            if (keys(user).length >= cap) throw fail()
          } else if (row.action === 'recover') {
            if (recoverable(row.recovery)?.user !== user) throw fail()
            db.run('UPDATE profiles SET recovery=NULL WHERE user=?', user)
            db.run('DELETE FROM sessions WHERE user=?', user)
            db.run('DELETE FROM passkeys WHERE user=?', user)
            db.run('DELETE FROM auth_states WHERE user=?', user)
            db.run('DELETE FROM passkey_flows WHERE user=?', user)
          } else if (row.action === 'create') {
            if (hasAccount(user)) throw fail()
            db.run('INSERT INTO users VALUES (?,?,NULL,?)', user, 'account-' + user, Date.now())
          } else throw fail()
          db.run(
            'INSERT INTO profiles(user,name) VALUES (?,?) ON CONFLICT(user) DO NOTHING',
            user,
            row.name,
          )
          db.run(
            'INSERT INTO passkeys VALUES (?,?,?,?,?,?,NULL)',
            credential.id,
            id(),
            user,
            Buffer.from(credential.publicKey).toString('base64url'),
            credential.counter,
            Date.now(),
          )
        })
      }
    } catch {
      throw fail()
    }
    // No asynchronous gap between the final verification and the session rotation.
    await sessions.open(req, reply, user)
    return { ok: true }
  })
  router.post(prefix + '/profile/name', async (req) => {
    browser(req)
    const input = z.strictObject({ account: z.uuid(), name }).parse(req.body)
    if (input.account !== (await sessions.require(req))) throw invalid(403)
    db.run(
      'INSERT INTO profiles(user,name) VALUES (?,?) ON CONFLICT(user) DO UPDATE SET name=excluded.name',
      input.account,
      input.name,
    )
    return { ok: true }
  })
  router.post(prefix + '/passkey/recovery', async (req) => {
    browser(req)
    const { account } = z.strictObject({ account: z.uuid() }).parse(req.body)
    fresh(sessionFor(req), account)
    if (!keys(account).length) throw invalid(403)
    const code = random()
    db.run('UPDATE profiles SET recovery=? WHERE user=?', recoveryHash(code), account)
    return { code }
  })
  router.post(prefix + '/passkey/remove', async (req) => {
    browser(req)
    const { account, ref } = z.strictObject({ account: z.uuid(), ref: z.uuid() }).parse(req.body)
    const session = sessionFor(req)
    return db.tx(() => {
      fresh(session, account)
      if (keys(account).length < 2)
        throw new RequestError(409, 'Add another passkey before removing the last one.')
      if (!db.one('SELECT 1 FROM passkeys WHERE user=? AND ref=?', account, ref)) throw invalid(403)
      db.run('DELETE FROM passkeys WHERE user=? AND ref=?', account, ref)
      db.run('DELETE FROM sessions WHERE user=? AND digest<>?', account, session)
      db.run('DELETE FROM passkey_flows WHERE user=?', account)
      db.run('DELETE FROM auth_states WHERE user=?', account)
      return { ok: true }
    })
  })
}
