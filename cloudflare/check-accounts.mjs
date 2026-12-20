// Local HTTPS and the built, minified Worker. Use a disposable virtual
// user-verifying authenticator. Never touch the host's credentials or keychain.
import { createRequire } from 'node:module'
import { chromium } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { runtime, origin } from './runtime.mjs'
import { loopback } from './loopback.mjs'
import { DropboxFixture } from '../tests/dropbox-fixture.ts'

const dir = await mkdtemp(join(tmpdir(), 'notive-credentials-'))
const persist = join(dir, 'state')
const store = new DropboxFixture()
let mf,
  server,
  browser,
  stage = 'prepare',
  observed = [],
  lastFinish
const check = (name) => {
  stage = name
  observed = []
}
const run = async (vars = {}, mode = true) => {
  await mf?.dispose()
  mf = await runtime(persist, vars, store.fetch, { accountsOnly: mode, broker: !mode })
}
const service = async (path, data, extra = {}, success = 200) => {
  const response = await mf.dispatchFetch(origin + '/api/v1' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      Origin: origin,
      'CF-Connecting-IP':
        extra.Origin === 'https://tauri.localhost'
          ? '192.0.2.2'
          : extra.Origin === 'https://notive.localhost'
            ? '192.0.2.3'
            : '192.0.2.4',
      'X-Folio-Client': '1',
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...extra,
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    redirect: 'manual',
  })
  assert.equal(response.status, success, 'Unexpected status ' + response.status + ' for ' + path)
  return response
}
const setupKey = async (page) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const add = async () =>
    (
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      })
    ).authenticatorId
  let authenticatorId = await add()
  return {
    count: async () =>
      (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.length,
    reset: async () => {
      await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId })
      authenticatorId = await add()
    },
  }
}

const test = async () => {
  await run()
  const proxy = await loopback(dir, async (url, init) => {
    const route = url.split('?')[0]
    const r = await mf.dispatchFetch(origin + url, init)
    if (route.startsWith('/api/')) observed.push(route + ' ' + r.status)
    if (route === '/api/v1/auth/passkey/finish' && r.ok) {
      lastFinish = init
      const cookies = r.headers.getSetCookie()
      assert.ok(
        cookies.some(
          (c) =>
            c.startsWith('__Host-folio-session=') &&
            /Secure/i.test(c) &&
            /HttpOnly/i.test(c) &&
            /SameSite=Lax/i.test(c),
        ),
      )
    }
    return r
  })
  server = proxy.server
  browser = await chromium.launch({ headless: true, args: proxy.args })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  })
  await context.addInitScript({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
  const p = await context.newPage()
  p.setDefaultTimeout(10000)
  const device = await setupKey(p)
  const button = (name) => p.getByRole('button', { name, exact: true })
  const click = async (name) => {
    check(name)
    await button(name).click()
  }
  const wait = async (name) => {
    await button(name).waitFor({ state: 'visible' })
  }
  const fits = async () =>
    assert.ok(
      await p.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('dialog,.dialogBody')].every(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      ),
    )
  const inspectDialog = async (view) => {
    check(view + ' accessibility')
    const dimensions = [
      [320, 580],
      [740, 360],
      [1366, 820],
      [390, 844],
    ]
    for (const [width, height] of dimensions) {
      await p.emulateMedia({ colorScheme: width === 320 || width === 1366 ? 'dark' : 'light' })
      await p.setViewportSize({ width, height })
      await p.evaluate(async () => {
        await document.fonts.ready
        await Promise.all(
          document
            .getAnimations()
            .filter((a) => a.effect?.getTiming().iterations !== Infinity)
            .map((a) => a.finished.catch(() => {})),
        )
      })
      await fits()
      if (width === 320 || width === 390) {
        const issues = await p.evaluate(async () => {
          const report = await window.axe.run(document.querySelector('dialog[open]'), {
            runOnly: {
              type: 'tag',
              values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
            },
          })
          return report.violations.map((v) => v.id)
        })
        if (issues.length) console.error(view, width, issues)
        assert.deepEqual(issues, [])
      }
    }
  }
  const profile = () =>
    p.evaluate(() =>
      fetch('/api/v1/auth/profile', { headers: { 'X-Folio-Client': '1' } }).then((r) => r.json()),
    )
  const closed = async () => {
    await wait('Sign in with a passkey')
    assert.equal((await profile()).signedIn, false)
  }
  const create = async (name) => {
    await click('Create an account')
    await p.getByLabel('Display name').fill(name)
    await inspectDialog('Create')
    await click('Create account with a passkey')
    await wait('Edit name')
    await fits()
    const r = await profile()
    assert.ok(r.signedIn && r.name === name && r.passkeys.length === 1 && r.devices === 1)
    return r.account
  }
  const replay = async () => {
    const replayed = await mf.dispatchFetch(origin + '/api/v1/auth/passkey/finish', lastFinish)
    assert.equal(replayed.status, 403)
    lastFinish = undefined
  }
  check('Load account')
  await p.goto(origin + '/')
  await click('Open navigation')
  await p.getByRole('link', { name: 'Sign in', exact: true }).click()
  await wait('Sign in with a passkey')
  assert.equal(p.url(), origin + '/app/')
  await closed()
  await inspectDialog('Sign in')
  assert.equal(await p.getByRole('group', { name: 'Sign in with storage' }).count(), 0)
  const user = await create('Test Robin')
  await inspectDialog('Profile')
  check('Safe pause with the same persistent store')
  await mf.dispose()
  mf = await runtime(persist, {}, undefined, { paused: true })
  const absent = await mf.dispatchFetch(origin + '/availability.json')
  assert.deepEqual(await absent.json(), { storage: 'local' })
  assert.equal((await mf.dispatchFetch(origin + '/app/')).status, 200)
  await service('/auth/profile', undefined, {}, 503)
  await service('/auth/passkey/start', { action: 'create', name: 'Paused' }, {}, 503)
  await run()
  assert.ok((await profile()).account === user)
  console.log(
    'PASS  Local editor during account maintenance, new requests blocked and original profile retained on resume.',
  )
  await replay()
  await click('Edit name')
  await p.getByLabel('Display name').fill('Élodie 旅')
  await click('Save name')
  await wait('Edit name')
  assert.equal((await profile()).name, 'Élodie 旅')
  await click('Sign out')
  await closed()
  await run()
  await click('Sign in with a passkey')
  await wait('Edit name')
  await replay()
  assert.ok((await profile()).account === user)
  console.log(
    'PASS  Passkey registration, profile rename, logout, cold Worker restart, discoverable login and single-use challenges.',
  )

  check('Local profile isolation')
  const uiOnly = async (path, data, status) => {
    const answered = await p.evaluate(
      async ({ path, data }) => {
        const res = await fetch('/api/v1/auth/' + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Folio-Client': '1' },
          body: JSON.stringify(data),
        })
        return res.status
      },
      { path, data },
    )
    assert.equal(answered, status)
  }
  await uiOnly('profile/name', { account: randomUUID(), name: 'Other account' }, 403)
  await uiOnly('passkey/start', { action: 'login' }, 409)
  await uiOnly('passkey/remove', { account: user, ref: (await profile()).passkeys[0].ref }, 409)
  await service(
    '/auth/passkey/start',
    { action: 'login' },
    { Origin: 'https://some.other.invalid' },
    403,
  )
  await service('/auth/passkey/start', { action: 'create', name: '<h1>unsafe</h1>' }, {}, 400)
  await service('/auth/passkey/start', { action: 'login' }, { Origin: 'https://tauri.localhost' }, 403)
  await service('/cloud/dropbox/authorize', { returnOrigin: origin }, {}, 404)
  const native = async (platform, viaSignIn = false) => {
    const Origin = 'https://' + platform + '.localhost'
    const challenge = await (
      await service('/auth/device/start', { provider: 'account' }, { Origin })
    ).json()
    if (viaSignIn) await click('Sign out')
    else await click('Close')
    await p.goto(origin + '/pair/#' + challenge.ticket)
    if (viaSignIn) await click('Sign in with a passkey')
    const code = p.getByLabel('8-digit code')
    await code.waitFor()
    await fits()
    assert.equal(p.url(), origin + '/pair/')
    await code.fill(challenge.code)
    await click('Approve this device')
    await p.getByText('Device approved', { exact: true }).waitFor()
    const poll = { proof: challenge.proof, ticket: challenge.ticket }
    const session = await (await service('/auth/device/poll', poll, { Origin })).json()
    assert.ok(session.state === 'approved' && !!session.token)
    await service('/auth/device/poll', poll, { Origin }, 410)
    const headers = { Origin, Authorization: 'Bearer ' + session.token }
    const before = await (await service('/auth/profile', undefined, headers)).json()
    assert.ok(before.signedIn && before.account === user)
    await service('/auth/passkey/recovery', { account: user }, headers, 403)
    await service(
      '/auth/delete',
      { account: user, vaults: [], confirmation: 'DELETE ACCOUNT' },
      headers,
      403,
    )
    const wrong = {
      ...headers,
      Origin: Origin.includes('tauri') ? 'https://notive.localhost' : 'https://tauri.localhost',
    }
    assert.equal((await (await service('/auth/profile', undefined, wrong)).json()).signedIn, false)
    await p.goto(origin + '/app/')
    await click('Notive account')
    await wait('Edit name')
    return headers
  }
  const android = await native('notive', true)
  const windows = await native('tauri')
  assert.equal((await profile()).devices, 3)
  console.log(
    'PASS  Android and Windows pairing in the browser, approval codes, origin-bound sessions, replay refusal and browser-only security actions.',
  )
  const revoked = async (headers) =>
    assert.equal((await (await service('/auth/profile', undefined, headers)).json()).signedIn, false)
  await click('Passkeys and recovery')
  await inspectDialog('Passkeys')
  await click('Get recovery code')
  await click('Generate recovery code')
  const value = p.getByLabel('One-time recovery code')
  const old = await value.inputValue()
  assert.ok(/^[a-zA-Z0-9_-]{43}$/.test(old))
  await fits()
  await click('I saved my code')
  await wait('Replace recovery code')
  await click('Replace recovery code')
  await click('Generate recovery code')
  const recovery = await value.inputValue()
  assert.ok(old !== recovery)
  await click('I saved my code')
  await wait('Add a passkey')
  await device.reset()
  await click('Add a passkey')
  await button('Remove').first().waitFor()
  assert.equal((await profile()).passkeys.length, 2)
  await button('Remove').first().click()
  await click('Remove passkey')
  await wait('Add a passkey')
  assert.equal((await profile()).passkeys.length, 1)
  await revoked(android)
  await revoked(windows)
  await click('Back')
  const lost = await native('notive')
  // Simulate loss of the old device and re-opening on another network after restart.
  await run()
  await click('Sign out')
  await click('Use a recovery code')
  await p.getByLabel('Recovery code').fill(old)
  await click('Recover account')
  await p.getByRole('alert').waitFor()
  assert.equal((await profile()).signedIn, false)
  await device.reset()
  await p.getByLabel('Recovery code').fill(recovery)
  await click('Recover account')
  await wait('Edit name')
  const after = await profile()
  assert.ok(
    after.signedIn &&
      after.account === user &&
      after.devices === 1 &&
      after.passkeys.length === 1 &&
      !after.recovery,
  )
  await revoked(lost)
  await service('/auth/passkey/start', { action: 'recover', code: recovery }, {}, 403)
  console.log(
    'PASS  Backup passkey, removal, recovery code replacement, one-use recovery, revoked sessions and profile preservation.',
  )
  const second = await native('tauri')
  await click('Sign out everywhere')
  await click('Sign out on every device')
  await closed()
  await revoked(second)
  await click('Sign in with a passkey')
  await wait('Edit name')
  await p.setViewportSize({ width: 1366, height: 820 })
  await fits()
  await click('Delete account')
  await inspectDialog('Delete')
  await p.getByLabel('Type DELETE ACCOUNT to confirm').fill('DELETE ACCOUNT')
  await click('Permanently delete account')
  await closed()
  await click('Sign in with a passkey')
  await p.getByRole('alert').waitFor()
  await closed()
  // The deleted passkey remains in the simulated password manager. Clear it
  // after verifying refusal so automatic selection can only choose the new key.
  assert.equal(await device.count(), 1)
  await device.reset()
  const replacement = await create('Élodie 旅')
  assert.equal(await device.count(), 1)
  assert.ok(user !== replacement)
  check('Do not bind a different signed-in browser to an existing app account')
  const source = { Origin: 'https://tauri.localhost' }
  const conflict = await (
    await service('/auth/device/start', { provider: 'account', expectedUser: user }, source)
  ).json()
  await uiOnly(
    'device/approve',
    { provider: 'account', ticket: conflict.ticket, code: conflict.code, confirm: true },
    403,
  )
  const stillPending = await (
    await service('/auth/device/poll', { ticket: conflict.ticket, proof: conflict.proof }, source)
  ).json()
  assert.equal(stillPending.state, 'pending')
  await service(
    '/auth/device/poll',
    { ticket: conflict.ticket, proof: conflict.proof, cancel: true },
    source,
  )
  console.log(
    'PASS  Signed-out, registration, profile, passkey and removal dialogs at four sizes with light and dark accessibility scans.',
  )
  console.log(
    'PASS  Global sign-out, confirmed profile deletion, removed login refusal and distinct accounts with the same display name.',
  )

  check('Local account directory upgrade')
  const fixture = {
    TOKEN_KEY: randomBytes(32).toString('base64'),
    DROPBOX_CLIENT_ID: store.client,
    DROPBOX_CLIENT_SECRET: store.secret,
  }
  const preparing = { ACCOUNT_ONLY: 'prepare-key' }
  for (const key of [{}, { TOKEN_KEY: 'entry-in-progress' }, { TOKEN_KEY: fixture.TOKEN_KEY }]) {
    await run({ ...preparing, ...key })
    assert.equal((await mf.dispatchFetch(origin + '/readyz')).status, 200)
    const current = await profile()
    assert.equal(current.account, replacement)
    assert.deepEqual(current.available, [])
    assert.deepEqual(current.providers, [])
  }
  check('Inert provider registrations')
  const staging = { ACCOUNT_ONLY: 'prepare-connections' }
  for (const secrets of [
    {},
    { DROPBOX_CLIENT_ID: fixture.DROPBOX_CLIENT_ID },
    { GOOGLE_CLIENT_SECRET: store.secret, TOKEN_KEY: 'unfinished' },
    fixture,
  ]) {
    await run({ ...staging, ...secrets })
    assert.equal((await mf.dispatchFetch(origin + '/readyz')).status, 200)
    const current = await profile()
    assert.equal(current.account, replacement)
    assert.deepEqual(current.available, [])
    assert.deepEqual(current.providers, [])
    for (const kind of ['dropbox', 'google', 'onedrive']) {
      // Use a distinct loopback fixture client for each provider. The shared
      // runtime caps all authorise routes together at 12 per minute per client.
      const ip = { google: '192.0.2.11', dropbox: '192.0.2.12', onedrive: '192.0.2.13' }[kind]
      await service(
        '/cloud/' + kind + '/authorize',
        { returnOrigin: origin },
        { 'CF-Connecting-IP': ip },
        404,
      )
    }
  }
  console.log(
    'PASS  Staged credentials remained inactive with partial and complete entries, existing passkeys and no provider routes.',
  )
  for (const unexpected of [
    fixture,
    { TOKEN_KEY: fixture.TOKEN_KEY },
    { ...preparing, ...fixture },
    { ...staging, ACCESS_MODE: 'review' },
    { ACCOUNT_ONLY: 'prepare-typo', ...fixture },
  ]) {
    await run(unexpected)
    assert.equal((await mf.dispatchFetch(origin + '/readyz')).status, 503)
  }
  console.log(
    'PASS  Manual key entry kept passkeys active with storage off and refused premature provider access.',
  )
  await run(fixture, false)
  assert.equal((await mf.dispatchFetch(origin + '/readyz')).status, 200)
  assert.ok((await profile()).account === replacement)
  await click('Sign out')
  await closed()
  // Reload the public manifest after the transition from accounts-only to broker.
  await p.goto(origin + '/')
  await p.goto(origin + '/app/#account')
  await wait('Sign in with Dropbox')
  assert.equal(await button('Sign in with Google Drive').count(), 0)
  assert.equal(await button('Sign in with OneDrive').count(), 0)
  await inspectDialog('Storage sign-in')
  await click('Create an account')
  assert.equal(await button('Sign in with Dropbox').count(), 0)
  await click('Back to sign in')
  await click('Sign in with Dropbox')
  await wait('Continue to Dropbox')
  assert.ok((await p.getByRole('dialog').innerText()).includes('adds a way to sign in'))
  await inspectDialog('Storage disclosure')
  await click('Cancel')
  assert.equal((await profile()).signedIn, false)
  await click('Notive account')
  await click('Sign in with a passkey')
  await wait('Edit name')
  const upgraded = await profile()
  assert.ok(upgraded.account === replacement && upgraded.passkeys.length === 1)
  assert.deepEqual(upgraded.available, ['dropbox'])
  assert.deepEqual(upgraded.providers, [])
  for (const previous of [
    {},
    preparing,
    { ...preparing, TOKEN_KEY: fixture.TOKEN_KEY },
    staging,
    { ...staging, ...fixture },
  ]) {
    await run(previous)
    assert.equal((await mf.dispatchFetch(origin + '/readyz')).status, 503)
  }
  await run(fixture, false)
  assert.ok((await profile()).account === replacement)
  await click('Sign out')
  await closed()
  console.log(
    'PASS  Local account upgrade preserved identity, skipped automatic storage consent and refused unsafe downgrades.',
  )
}
try {
  await test()
} catch (e) {
  // Avoid disclosing options, assertions, device codes, cookies or profile content.
  console.error(
    'Account check failed at',
    stage,
    e.name,
    observed.slice(-8).join(' '),
    e.stack?.match(/check-accounts\.mjs:\d+:\d+/g)?.slice(0, 2),
  )
  process.exitCode = 1
} finally {
  await browser?.close()
  server?.close()
  await mf?.dispose()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
