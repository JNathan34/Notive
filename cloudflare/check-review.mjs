// Verify the separately gated operator package. The local runtime intercepts all requests.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { loopback } from './loopback.mjs'
import { randomBytes, randomUUID } from 'node:crypto'
import { runtime, origin } from './runtime.mjs'
import { DropboxFixture } from '../tests/dropbox-fixture.ts'
import { callbackAddresses } from '../scripts/live-cloud.ts'
import { checkFeed, publicFeed } from '../scripts/update-feed.mjs'
import { checkBytes, releasePath, updateFile } from '../packages/security/updates.ts'
import { staged } from './verify-staging.mjs'
const load = async (name) =>
  JSON.parse(await readFile(new URL('.wrangler/' + name + '.json', import.meta.url), 'utf8'))
const isolated = await load('isolated')
const release = await load('notive')
const staticSite = await load('site-only')
const accounts = await load('accounts')
const prepare = await load('prepare-key')
assert.deepEqual(prepare, { ...accounts, vars: { ...accounts.vars, ACCOUNT_ONLY: 'prepare-key' } })
assert.deepEqual(await load('prepare-connections'), {
  ...accounts,
  vars: { ...accounts.vars, ACCOUNT_ONLY: 'prepare-connections' },
})
const pending = await load('prepare-connections')
const entries = [
  ...Object.entries(pending.vars).map(([name, text]) => ({ name, type: 'plain_text', text })),
  { name: 'ASSETS', type: 'assets' },
  ...pending.durable_objects.bindings.map(({ name }) => ({ name, type: 'durable_object_namespace' })),
  ...pending.ratelimits.map(({ name }) => ({ name, type: 'ratelimit' })),
  ...['GOOGLE', 'DROPBOX', 'ONEDRIVE'].flatMap((key) =>
    ['ID', 'SECRET'].map((suffix) => ({ name: key + '_CLIENT_' + suffix, type: 'secret_text' })),
  ),
]
const encryption = { name: 'TOKEN_KEY', type: 'secret_text' }
assert.equal(staged(entries), false)
assert.equal(staged([...entries, encryption]), true)
for (const invalid of [
  entries.slice(0, -1),
  [...entries, entries[0]],
  [...entries, { ...encryption, type: 'plain_text' }],
  entries.map((e) => (e.name === 'GOOGLE_CLIENT_SECRET' ? { ...e, type: 'plain_text' } : e)),
  entries.map((e) => (e.name === 'PUBLIC_ORIGIN' ? { ...e, text: 'https://other.invalid' } : e)),
  entries.map((e) => (e.name === 'ACCOUNT_ONLY' ? { ...e, text: 'false' } : e)),
  [...entries, { name: 'REVIEW_KEY', type: 'secret_text' }],
])
  assert.throws(() => staged(invalid))
const paused = await load('paused')
assert.deepEqual(paused.durable_objects, accounts.durable_objects)
assert.deepEqual(paused.migrations, accounts.migrations)
assert.equal(paused.vars.SERVICE_PAUSED, 'true')
assert.equal(paused.assets.directory, './site-only')
assert.equal(accounts.vars.SERVICE_PAUSED, 'false')
assert.deepEqual(accounts.routes, release.routes)
assert.equal(accounts.name, release.name)
assert.equal(accounts.secrets, undefined)
assert.equal(accounts.vars.ACCOUNT_ONLY, 'true')
assert.equal(release.vars.ACCOUNT_ONLY, 'false')
assert.equal(accounts.assets.directory, './accounts')
assert.deepEqual(accounts.durable_objects, release.durable_objects)
assert.deepEqual(accounts.migrations, release.migrations)
const expectedUpdates = await checkFeed()
const direct = await publicFeed()
for (const folder of ['site-only', 'release', 'accounts', 'public']) {
  const root = new URL('.wrangler/' + folder + '/', import.meta.url)
  const paths = (await readdir(root, { recursive: true })).map((name) => name.replaceAll('\\', '/'))
  const binaries = paths.filter((p) => /\.(?:exe|apk|aab)$/i.test(p))
  const page = await readFile(new URL('welcome/download/index.html', root), 'utf8')
  const published = folder === 'release' && paths.includes('updates/v1/SHA256SUMS.txt')
  const files = published ? direct.flatMap(({ release }) => (release ? [release] : [])) : []
  const expected = files.map((r) => new URL(releasePath(r)).pathname.slice(1))
  assert.deepEqual(binaries.sort(), expected.sort(), 'Exact installer set in ' + folder)
  assert.equal(page.includes('Public test builds'), published)
  assert.equal(page.includes('/updates/v1/'), published)
  assert.equal(paths.includes('updates/v1/SHA256SUMS.txt'), published)
  assert.doesNotMatch(await readFile(new URL('sw.js', root), 'utf8'), /\/updates\/v1\//)
  if (folder === 'public') continue
  const headers = (await readFile(new URL('_headers', root), 'utf8')).replaceAll('\r', '')
  assert(
    headers.includes(
      '/updates/v1/*\n  Access-Control-Allow-Origin: *\n  ! Cross-Origin-Resource-Policy\n  Cache-Control: no-store',
    ),
  )
  for (const record of published ? direct : expectedUpdates) {
    const target = record.release?.target ?? record.target
    const entry = new URL('updates/v1/' + target + '.json', root)
    assert.deepEqual(JSON.parse(await readFile(entry, 'utf8')), record)
  }
  for (const r of files) {
    const path = new URL(releasePath(r)).pathname
    await checkBytes(r, await readFile(new URL(path.slice(1), root)))
    assert(page.includes('href="' + path + '"') && page.includes(r.sha256))
    assert(headers.includes('Content-Disposition: attachment; filename="' + updateFile(r) + '"'))
  }
}
console.log('PASS  Signed update records, download links and isolated package inventories.')
const test = isolated.vars.PUBLIC_ORIGIN
assert.equal(test, 'https://notive-test.plexpoint.uk')
assert.notEqual(test, origin)
assert.notEqual(isolated.name, release.name)
assert.equal(isolated.vars.ACCESS_MODE, 'review')
assert.equal(isolated.assets.run_worker_first, true)
assert.deepEqual(isolated.secrets.required, ['TOKEN_KEY', 'REVIEW_KEY'])
assert.equal(release.vars.ACCESS_MODE, 'public')
assert.equal(release.assets.run_worker_first, false)
assert.equal(release.vars.PUBLIC_ORIGIN, origin)
assert.deepEqual(staticSite.routes, release.routes)
assert.equal(staticSite.name, release.name)
assert.deepEqual(
  Object.keys(staticSite).sort(),
  [
    '$schema',
    'name',
    'compatibility_date',
    'workers_dev',
    'preview_urls',
    'upload_source_maps',
    'routes',
    'assets',
  ].sort(),
)
assert.deepEqual(Object.keys(staticSite.assets).sort(), [
  'directory',
  'html_handling',
  'not_found_handling',
])
assert.ok(
  !isolated.ratelimits.some((r) => release.ratelimits.some((x) => r.namespace_id === x.namespace_id)),
)
for (const [cfg, host] of [
  [isolated, test],
  [release, origin],
  [staticSite, origin],
  [accounts, origin],
  [paused, origin],
]) {
  assert.equal(cfg.workers_dev, false)
  assert.equal(cfg.preview_urls, false)
  assert.equal(cfg.upload_source_maps, false)
  assert.deepEqual(cfg.routes, [{ pattern: new URL(host).hostname, custom_domain: true }])
}
const setup = await readFile(new URL('../docs/SETUP.md', import.meta.url), 'utf8')
for (const address of [test, origin].flatMap(callbackAddresses))
  assert.equal(setup.split(address).length, 2, 'Each callback must appear once in the owner guide.')
for (const edition of [isolated, release, accounts, paused])
  assert.ok(edition.compatibility_flags.includes('fetch_redirect_error'))
const storage = new DropboxFixture()
const access = randomBytes(32).toString('base64url')
const env = {
  TOKEN_KEY: randomBytes(32).toString('base64'),
  REVIEW_KEY: access,
  DROPBOX_CLIENT_ID: storage.client,
  DROPBOX_CLIENT_SECRET: storage.secret,
}
const worker = await runtime(false, env, storage.fetch, { isolated: true })
const call = (path, options = {}) =>
  worker.dispatchFetch(test + path, { ...options, redirect: 'manual' })
function get(response, name) {
  const header = response.headers.getSetCookie().find((s) => s.startsWith(name + '='))
  assert.ok(
    header && /Secure/i.test(header) && /HttpOnly/i.test(header) && /SameSite=Lax/i.test(header),
    'Expected a secure cookie',
  )
  return header.split(';')[0]
}
try {
  assert.equal((await worker.dispatchFetch(origin + '/livez')).status, 403)
  assert.equal((await call('/livez')).status, 200)
  assert.equal((await call('/readyz')).status, 403)
  for (const path of ['/app/', '/welcome/', '/pair/']) assert.equal((await call(path)).status, 401)
  for (const path of ['/sw.js', '/api/v1/setup', '/notices.txt', '/welcome/media/Field-atlas.zip'])
    assert.equal((await call(path)).status, 403)
  for (const Origin of ['null', '', origin, 'https://example.invalid']) {
    const denied = await call('/app/', {
      method: 'POST',
      headers: { Origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access }).toString(),
    })
    assert.equal(denied.status, 403)
    assert.equal(denied.headers.has('set-cookie'), false)
  }
  const auth = await call('/app/', {
    method: 'POST',
    headers: { Origin: test, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access }).toString(),
  })
  assert.equal(auth.status, 303)
  assert.equal(auth.headers.get('location'), '/app/')
  const cookie = get(auth, '__Host-notive-review')
  const headers = { Origin: test, 'X-Folio-Client': '1', cookie }
  const check = async (path) => {
    const res = await call(path, { headers })
    assert.equal(res.status, 200, path)
    assert.ok(res.headers.get('cache-control').includes('no-store'))
    return res
  }
  assert.deepEqual(await (await check('/readyz')).json(), { ok: true })
  const workerSource = await (await check('/sw.js')).text()
  assert.ok(workerSource.includes('const protectedReview = true'))
  assert.equal((await check('/app/')).headers.get('referrer-policy'), 'no-referrer')
  await check('/pair/')
  assert.deepEqual(await (await check('/availability.json')).json(), {
    storage: 'broker',
    accounts: 'passkey',
  })
  await check('/welcome/help/')
  assert.deepEqual((await (await check('/api/v1/setup')).json()).available, ['dropbox'])
  // Verify the actual navigation POST. Constructing an Origin header in the
  // HTTP test above cannot reproduce a browser omitting the initiating origin.
  const dir = await mkdtemp(join(tmpdir(), 'notive-review-form-'))
  let server, browser
  try {
    const local = await loopback(dir, call, test)
    server = local.server
    browser = await chromium.launch({ args: local.args })
    const p = await browser.newPage()
    const login = await p.goto(test + '/app/')
    assert.equal(login.status(), 401)
    assert.match(login.headers()['cache-control'], /no-store/)
    await p.getByLabel('Review passphrase').fill(access)
    const button = (name) => p.getByRole('button', { name, exact: true })
    const [response] = await Promise.all([
      p.waitForResponse((res) => res.request().method() === 'POST' && res.url() === test + '/app/'),
      button('Open Notive').click(),
    ])
    assert.equal(response.status(), 303, 'Review form must accept a same-origin browser POST')
    await expect(button('Dropbox')).toHaveAccessibleDescription('Connect')
    await expect(button('Google Drive')).toHaveAccessibleDescription('Sign-in off')
    await expect(button('OneDrive')).toHaveAccessibleDescription('Sign-in off')
    await button('Dropbox').click()
    await expect(button('Continue to Dropbox')).toBeEnabled()
    await button('Cancel').click()
    // Exercise the cloud-only Sync screen on loopback. Use the fixture's own
    // PKCE flow and session, without ever navigating to a provider website.
    const begin = await p.evaluate(async () => {
      const r = await fetch('/api/v1/cloud/dropbox/authorize', {
        method: 'POST',
        headers: { 'X-Folio-Client': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnOrigin: location.origin }),
      })
      if (!r.ok) throw Error('Test connection could not start')
      return (await r.json()).url
    })
    const fixture = new URL(begin)
    storage.challenge = fixture.searchParams.get('code_challenge')
    const query = new URLSearchParams({ code: randomUUID(), state: fixture.searchParams.get('state') })
    const paths = []
    p.on('request', (req) => paths.push(new URL(req.url()).pathname))
    await p.goto(test + '/api/v1/cloud/dropbox/callback?' + query)
    await p.getByLabel('New vault name').fill('Trial', { timeout: 10000 })
    await button('Create vault').click()
    await button('Sync activity').click({ timeout: 10000 })
    await expect(p.getByRole('heading', { name: 'Connection details' })).toBeVisible()
    await button('Test connection').click()
    await expect(p.getByText(/Connected ·/)).toBeVisible()
    await expect(button('Manage account')).toBeEnabled()
    assert.equal(
      paths.includes('/api/v1/status'),
      false,
      'Cloud storage has no server diagnostics endpoint',
    )
    await expect(p.getByRole('alert')).toHaveCount(0)
    console.log(
      'PASS  Cloud vault connection details and provider health without a server diagnostics request.',
    )
    // The callback can begin before activation and finish after clients.claim().
    // Check activation first, then require control on the offline navigation.
    await p.waitForFunction(
      async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated',
      null,
      { timeout: 12000 },
    )
    await p.context().setOffline(true)
    const offline = await p.reload()
    assert.equal(offline.status(), 200)
    assert.ok(offline.fromServiceWorker())
    assert.ok(await p.evaluate(() => navigator.serviceWorker.controller?.state === 'activated'))
    await expect(button('Sync activity')).toBeVisible()
    await p.context().setOffline(false)
    await p.context().clearCookies()
    const locked = await p.reload()
    assert.equal(locked.status(), 401)
    await expect(p.getByLabel('Review passphrase')).toBeVisible()
    console.log('PASS  Browser gate, scoped availability and lock after clearing the session.')
  } finally {
    await browser?.close()
    server?.close()
    await rm(dir, { recursive: true, force: true })
  }
  const start = await call('/api/v1/cloud/dropbox/authorize', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnOrigin: test }),
  })
  assert.equal(start.status, 200)
  const binding = get(start, 'folio-oauth-binding')
  const url = new URL((await start.json()).url)
  assert.equal(url.searchParams.get('redirect_uri'), callbackAddresses(test)[0])
  storage.challenge = url.searchParams.get('code_challenge')
  const back =
    '/api/v1/cloud/dropbox/callback?' +
    new URLSearchParams({ code: randomUUID(), state: url.searchParams.get('state') })
  assert.equal((await call(back, { headers: { cookie: binding } })).status, 403)
  const result = await call(back, { headers: { cookie: cookie + '; ' + binding } })
  assert.equal(result.status, 302)
  assert.equal(result.headers.get('location'), '/app/?connected=dropbox')
  const session = get(result, '__Host-folio-session')
  assert.equal((await call('/api/v1/setup', { headers: { ...headers, cookie: session } })).status, 403)
  assert.ok(
    (
      await (
        await call('/api/v1/setup', { headers: { ...headers, cookie: cookie + '; ' + session } })
      ).json()
    ).user,
  )
  console.log(
    'Isolated test domain, private assets, browser gate, scoped synthetic callback, session separation and static site configuration passed.',
  )
} finally {
  await worker.dispose()
}
