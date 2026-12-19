import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { runtime, origin } from './runtime.mjs'
import { sha, id } from '../packages/core/bytes.ts'
import { HttpProvider, cloudCapabilities } from '../packages/providers/index.ts'
import { checkStorage } from '../packages/testing/storage-check.ts'
import { checkRecovery, checkPeers, checkResume } from '../scripts/live-cloud.ts'
import { DropboxFixture } from '../tests/dropbox-fixture.ts'

const persist = await mkdtemp(join(tmpdir(), 'notive-edge-'))
const storage = new DropboxFixture()
const vars = {
  ACCESS_MODE: 'public',
  TOKEN_KEY: randomBytes(32).toString('base64'),
  DROPBOX_CLIENT_ID: storage.client,
  DROPBOX_CLIENT_SECRET: storage.secret,
}
let mf
const restart = async (options = {}) => {
  await mf?.dispose()
  mf = await runtime(persist, { ...vars, ...options }, storage.fetch)
}
const call = (path, init = {}) => mf.dispatchFetch(origin + path, { ...init, redirect: 'manual' })
const status = async (promise, code = 200) => {
  const r = await promise
  assert.equal(r.status, code, 'Response status ' + r.status + ' (expected ' + code + ')')
  return r
}
const prefix = '/api/v1'
const headers = { 'X-Folio-Client': '1', Origin: origin }
try {
  await restart()
  await status(call('/livez'))
  await status(call('/readyz'))
  await status(call('/'))
  await status(call('/welcome/'))
  await status(call('/app/'))
  await status(call('/sw.js'))
  const info = await (await status(call(prefix + '/setup', { headers }))).json()
  assert.deepEqual(info, {
    hosted: true,
    needsSetup: false,
    available: ['dropbox'],
    linked: [],
    cloudOnly: true,
    maxFileBytes: 16777216,
  })
  console.log('Verified local Workers runtime, app shell and directory.')

  const send = (path, data, extra = {}) =>
    call(prefix + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        ...headers,
        ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...extra,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
  const json = async (p) => (await status(p)).json()
  await status(call(prefix + '/setup'), 403)
  await status(send('/setup', undefined, { Origin: 'https://invalid.example' }), 403)
  await status(send('/setup', { username: 'wrong' }), 404)
  await status(send('/vaults'), 403)
  await status(send('/cloud/dropbox/authorize', { returnOrigin: 'https://untrusted.invalid' }), 400)
  await status(send('/cloud/dropbox/authorize', { returnOrigin: origin, purpose: 'backup' }), 403)
  await status(send('/cloud/dropbox/vaults'), 401)
  const parseCookie = (res, key) => {
    const found = res.headers.getSetCookie().find((s) => s.startsWith(key + '='))
    assert.ok(
      found && /HttpOnly/i.test(found) && /Secure/i.test(found) && /SameSite=Lax/i.test(found),
      'Secure service cookie was not received.',
    )
    return found.split(';')[0]
  }
  const signIn = async (cold = false) => {
    const start = await status(send('/cloud/dropbox/authorize', { returnOrigin: origin }))
    const binding = parseCookie(start, 'folio-oauth-binding')
    const login = new URL((await start.json()).url)
    assert.equal(login.origin, 'https://www.dropbox.com')
    assert.equal(login.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(login.searchParams.get('redirect_uri') === origin + prefix + '/cloud/dropbox/callback')
    storage.challenge = login.searchParams.get('code_challenge')
    const url =
      prefix +
      '/cloud/dropbox/callback?' +
      new URLSearchParams({ state: login.searchParams.get('state'), code: id() })
    if (cold) await restart()
    const rejected = await status(call(url), 302)
    assert.equal(rejected.headers.get('location'), '/app/?connection_error=dropbox')
    const finish = () => status(call(url, { headers: { cookie: binding } }), 302)
    const redirect = await finish()
    assert.equal(redirect.headers.get('location'), '/app/?connected=dropbox')
    assert.equal((await finish()).headers.get('location'), '/app/?connection_error=dropbox')
    const cookie = parseCookie(redirect, '__Host-folio-session')
    const pair = await json(send('/cloud/dropbox/authorize', { returnOrigin: origin }, { cookie }))
    assert.ok(pair.account === storage.account && pair.link)
    const auth = {
      cookie,
      'X-Folio-Account': await sha('dropbox:' + pair.account),
      'X-Folio-Link': pair.link,
    }
    return auth
  }
  const first = await signIn(true)
  const profileFor = (auth) => json(send('/auth/profile', undefined, auth))
  const firstProfile = await profileFor(first)
  assert.ok(
    firstProfile.signedIn && firstProfile.providers.length === 1 && firstProfile.passkeys.length === 0,
  )
  assert.deepEqual(firstProfile.providers, [
    { provider: 'dropbox', account: storage.account, link: first['X-Folio-Link'] },
  ])
  const enrollment = await json(
    send('/auth/passkey/start', { action: 'add', account: firstProfile.account }, first),
  )
  assert.equal(enrollment.options.rp.id, new URL(origin).hostname)
  assert.equal(enrollment.options.authenticatorSelection.userVerification, 'required')
  await status(send('/auth/passkey/recovery', { account: firstProfile.account }, first), 403)
  const roots = '/cloud/dropbox/vaults'
  await status(send(roots, undefined, { cookie: first.cookie }), 428)
  await status(send(roots, undefined, { ...first, 'X-Folio-Account': await sha('other') }), 403)
  await status(send(roots, undefined, { ...first, 'X-Folio-Link': await sha('other') }), 403)
  assert.deepEqual(await json(send(roots, undefined, first)), { vaults: [] })
  assert.equal(storage.renewed, 1)
  const root = await json(send(roots, { name: 'Trial' }, first))
  assert.ok(root.id === storage.root.id)
  console.log(
    'Verified persistent state, PKCE, callback replay denial, account and link checks, refresh and root creation with a Dropbox fixture.',
  )
  const device = (auth) =>
    new HttpProvider(
      {
        provider: 'dropbox',
        account: storage.account,
        linkId: auth['X-Folio-Link'],
        root: root.id,
        origin,
      },
      cloudCapabilities.dropbox,
      async (url, init) => {
        const options = {
          ...init,
          headers: { ...Object.fromEntries(init.headers), cookie: auth.cookie, Origin: origin },
        }
        if (init.body instanceof Blob) options.body = new Uint8Array(await init.body.arrayBuffer())
        if (!url.startsWith(origin + prefix + '/')) throw Error('Unexpected test URL.')
        return call(url.slice(origin.length), options)
      },
    )
  const client = device(first)
  const check = await checkStorage(client, storage.account, true)
  assert.ok(check.passed.length >= 15)
  console.log(
    'Verified ' +
      check.passed.length +
      ' storage checks in workerd including Unicode paths, empty files and a 12 MiB multipart transfer.',
  )

  const second = await signIn()
  assert.ok(first.cookie !== second.cookie)
  assert.ok(first['X-Folio-Link'] === second['X-Folio-Link'])
  assert.equal((await profileFor(second)).account, firstProfile.account)
  const laptop = device(second)
  await checkPeers(client, laptop, storage.account)
  await checkRecovery(client, storage.account)
  await checkResume(client, laptop, storage.account)
  const rootPath = roots + '/' + encodeURIComponent(root.id)
  const uploads = rootPath + '/transfers'
  const data = Buffer.alloc(4 * 1024 * 1024 + 32, 67)
  const spec = {
    path: 'Attachments/continued.bin',
    hash: await sha(data),
    size: data.length,
    operation: id(),
  }
  await status(send(uploads, { ...spec, size: 16 * 1024 * 1024 + 1 }, first), 413)
  const started = await json(send(uploads, spec, first))
  const slice = data.subarray(0, 2 * 1024 * 1024)
  const putPart = async (h) =>
    call(prefix + uploads + '/' + started.token + '/0', {
      method: 'PUT',
      headers: {
        ...headers,
        ...h,
        'Content-Type': 'application/octet-stream',
        'X-Content-SHA256': await sha(slice),
      },
      body: slice,
    })
  await status(putPart(first))
  const pair = (native) => ({ Origin: native })
  const android = pair('https://notive.localhost')
  const ticket = await json(send('/auth/device/start', { provider: 'dropbox' }, android))
  await status(
    send(
      '/auth/device/approve',
      { ticket: ticket.ticket, provider: 'dropbox', code: ticket.code, confirm: true },
      first,
    ),
  )
  await restart()
  const resume = await json(send(uploads, spec, second))
  assert.ok(started.token === resume.token)
  assert.deepEqual(resume.received, [0])
  const poll = { ticket: ticket.ticket, proof: ticket.proof }
  await status(send('/auth/device/poll', poll, pair('https://tauri.localhost')), 403)
  const accepted = await json(send('/auth/device/poll', poll, android))
  assert.equal(accepted.state, 'approved')
  await status(send('/auth/device/poll', poll, android), 410)
  const mobile = {
    ...android,
    Authorization: 'Bearer ' + accepted.token,
    'X-Folio-Account': first['X-Folio-Account'],
    'X-Folio-Link': first['X-Folio-Link'],
  }
  const mobileResult = await status(send(roots, undefined, mobile))
  assert.equal(mobileResult.headers.get('Access-Control-Allow-Origin'), android.Origin)
  assert.equal(mobileResult.headers.get('Access-Control-Allow-Credentials'), null)
  await status(send(roots, undefined, { ...mobile, cookie: first.cookie }), 403)
  await status(send(roots, undefined, { ...mobile, Origin: 'https://tauri.localhost' }), 401)
  await status(send('/auth/delete', {}, mobile), 403)
  const progress = []
  const finished = await laptop.write(spec.path, new Blob([data]), undefined, spec.operation, {
    progress: (n) => progress.push(n),
  })
  assert.equal(progress[0], slice.length)
  assert.ok((await sha(await client.read(finished))) === spec.hash)
  await status(putPart(first), 409)
  console.log(
    'Verified conflict handling, recovery and native session binding, including a cold restart after one accepted encrypted upload part.',
  )
  const abandoned = { ...spec, operation: id() }
  const other = await json(send(uploads, abandoned, first))
  const tokenPath = uploads + '/' + other.token + '/finish'
  await status(send(tokenPath, abandoned, first), 409)
  await restart({ TOKEN_KEY: randomBytes(32).toString('base64') })
  await status(call('/readyz'), 503)
  await status(send(roots, undefined, first), 503)
  await restart()
  await status(call('/readyz'))
  await status(send(roots, undefined, first))
  const end = await json(send('/cloud/dropbox/disconnect', {}, first))
  assert.ok(end.signedOut === true)
  for (const h of [first, second, mobile]) await status(send(roots, undefined, h), 401)
  assert.equal((await profileFor(first)).signedIn, false)
  const again = await signIn()
  assert.equal((await profileFor(again)).account, firstProfile.account)
  await status(send(tokenPath, abandoned, again), 409)
  const restarted = await json(send(uploads, abandoned, again))
  assert.ok(restarted.token !== other.token)
  assert.deepEqual(restarted.received, [])
  assert.ok((await device(again).list()).files.length > 0)
  const who = await json(send('/auth/account', undefined, again))
  await status(
    send('/auth/delete', { account: who.id, vaults: [], confirmation: 'DELETE ACCOUNT' }, again),
  )
  await status(send(roots, undefined, again), 401)
  assert.ok(storage.files.size > 0)
  console.log(
    'Verified wrong-key rejection, disconnect, session revocation, re-link isolation and account removal with provider files retained.',
  )

  await restart({ ACCESS_MODE: 'review', REVIEW_KEY: '' })
  await status(call('/'), 503)
  const access = randomBytes(32).toString('base64url')
  await restart({ ACCESS_MODE: 'review', REVIEW_KEY: access })
  await status(call('/'), 401)
  await status(call('/app/'), 401)
  await status(call('/sw.js'), 403)
  await status(send('/setup'), 403)
  const form = (key, from = origin) =>
    call('/', {
      method: 'POST',
      headers: { origin: from, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access: key }).toString(),
    })
  await status(form('bad'), 403)
  await status(form(access, 'https://other.invalid'), 403)
  const success = await status(form(access), 303)
  const cookie = parseCookie(success, '__Host-notive-review')
  const shell = await status(call('/app/', { headers: { cookie } }))
  assert.ok(shell.headers.get('content-security-policy').includes("frame-ancestors 'none'"))
  assert.equal(shell.headers.get('cache-control'), 'private, no-store')
  await status(call('/app/', { headers: { cookie: cookie + '2' } }), 401)
  await status(send('/setup', undefined, { cookie }))
  console.log('Verified closed-by-default review access, origin checks and signed review cookies.')
} finally {
  await mf?.dispose()
  await rm(persist, { recursive: true, force: true })
}
