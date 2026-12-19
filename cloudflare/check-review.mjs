// Verify the separately gated operator package. The local runtime intercepts all requests.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { runtime, origin } from './runtime.mjs'
import { DropboxFixture } from '../tests/dropbox-fixture.ts'
import { callbackAddresses } from '../scripts/live-cloud.ts'
import { checkFeed } from '../scripts/update-feed.mjs'
const load = async (name) =>
  JSON.parse(await readFile(new URL('.wrangler/' + name + '.json', import.meta.url), 'utf8'))
const isolated = await load('isolated')
const release = await load('notive')
const staticSite = await load('site-only')
const accounts = await load('accounts')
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
for (const folder of ['site-only', 'release', 'accounts']) {
  const headers = await readFile(new URL('.wrangler/' + folder + '/_headers', import.meta.url), 'utf8')
  assert(
    headers
      .replaceAll('\r', '')
      .includes(
        '/updates/v1/*\n  Access-Control-Allow-Origin: *\n  ! Cross-Origin-Resource-Policy\n  Cache-Control: no-store',
      ),
  )
  for (const record of expectedUpdates) {
    const target = record.release?.target ?? record.target
    const entry = new URL('.wrangler/' + folder + '/updates/v1/' + target + '.json', import.meta.url)
    assert.deepEqual(JSON.parse(await readFile(entry, 'utf8')), record)
  }
}
console.log('PASS  All four update records in each public build with anonymous no-store access.')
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
  await check('/app/')
  await check('/pair/')
  assert.deepEqual(await (await check('/availability.json')).json(), {
    storage: 'broker',
    accounts: 'passkey',
  })
  await check('/welcome/help/')
  assert.deepEqual((await (await check('/api/v1/setup')).json()).available, ['dropbox'])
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
