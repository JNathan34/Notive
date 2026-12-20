// Each run starts a real local workerd process and an independent, synthetic drive.
// Its outbound service catches every provider request. No cloud credentials are used.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { runtime, origin } from './runtime.mjs'
import { service, account, filename, vault, googleScope, msScope } from '../tests/tree-fixture.ts'
import { id, sha } from '../packages/core/bytes.ts'
import { HttpProvider, cloudCapabilities, verifiedRead } from '../packages/providers/index.ts'
import { accountTransport, json } from '../packages/providers/http.ts'
import { threshold } from '../packages/providers/upload.ts'
import { checkDisconnect } from '../scripts/live-cloud.ts'

for (const kind of ['google', 'onedrive']) {
  const local = await mkdtemp(join(tmpdir(), 'notive-tree-'))
  const remote = service(kind, true)
  const vars = { ...remote.env, ACCESS_MODE: 'public', TOKEN_KEY: randomBytes(32).toString('base64') }
  let worker
  const reboot = async () => {
    await worker?.dispose()
    worker = await runtime(local, vars, remote.upstream)
  }
  const path = '/cloud/' + kind
  const prefix = origin + '/api/v1' + path
  const cookies = (r, key) => {
    const value = r.headers.getSetCookie().find((s) => s.startsWith(key + '='))
    assert.ok(
      value && /HttpOnly/i.test(value) && /Secure/i.test(value) && /SameSite=Lax/i.test(value),
      'Secure session cookie missing',
    )
    return value.split(';')[0]
  }
  try {
    await reboot()
    const begin = () =>
      worker.dispatchFetch(prefix + '/authorize', {
        method: 'POST',
        redirect: 'manual',
        headers: { Origin: origin, 'X-Folio-Client': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnOrigin: origin }),
      })
    const attempt = await begin()
    assert.equal(attempt.status, 200)
    const binding = cookies(attempt, 'folio-oauth-binding')
    const rejected = new URL((await attempt.json()).url)
    const state = rejected.searchParams.get('state')
    const reply = (fields) =>
      worker.dispatchFetch(prefix + '/callback?' + new URLSearchParams({ state, ...fields }), {
        redirect: 'manual',
        headers: { cookie: binding },
      })
    const denied = await reply({
      error: 'access_denied',
      error_description: 'Private organisation detail',
    })
    assert.equal(denied.status, 302)
    assert.equal(denied.headers.get('Location'), '/app/?connection_error=' + kind)
    assert.equal(denied.headers.get('Cache-Control'), 'no-store')
    assert.equal(cookies(denied, 'folio-oauth-binding'), 'folio-oauth-binding=')
    assert.ok(!denied.headers.getSetCookie().some((s) => s.startsWith('__Host-folio-session=')))
    remote.controls.challenge = rejected.searchParams.get('code_challenge')
    assert.equal(
      (await reply({ code: id() })).headers.get('Location'),
      '/app/?connection_error=' + kind,
    )
    const auth = await begin()
    assert.equal(auth.status, 200)
    const challenge = cookies(auth, 'folio-oauth-binding')
    const login = new URL((await auth.json()).url)
    assert.equal(login.host, kind === 'google' ? 'accounts.google.com' : 'login.microsoftonline.com')
    assert.equal(
      login.searchParams.get('scope'),
      kind === 'google' ? googleScope : 'offline_access ' + msScope,
    )
    assert.equal(login.searchParams.get('prompt'), kind === 'onedrive' ? 'select_account' : 'consent')
    assert.equal(login.searchParams.get('redirect_uri'), prefix + '/callback')
    assert.equal(login.searchParams.get('code_challenge_method'), 'S256')
    remote.controls.challenge = login.searchParams.get('code_challenge')
    const result = await worker.dispatchFetch(
      prefix +
        '/callback?' +
        new URLSearchParams({ state: login.searchParams.get('state'), code: id() }),
      { redirect: 'manual', headers: { cookie: challenge } },
    )
    assert.equal(result.status, 302)
    assert.equal(result.headers.get('Location'), '/app/?connected=' + kind)
    const cookie = cookies(result, '__Host-folio-session')
    const send = async (url, init) => {
      assert.ok(url.startsWith(origin + '/api/v1/'))
      const headers = { ...Object.fromEntries(new Headers(init.headers)), cookie, Origin: origin }
      const body = init.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : init.body
      return worker.dispatchFetch(url, { ...init, headers, body })
    }
    const link = await json(origin, path + '/authorize', { returnOrigin: origin }, send)
    assert.equal(link.account, account)
    const profile = () => json(origin, '/auth/profile', undefined, send)
    const owner = await profile()
    assert.ok(owner.signedIn && owner.passkeys.length === 0)
    assert.deepEqual(owner.providers, [{ provider: kind, account, link: link.link }])
    await json(origin, '/auth/profile/name', { account: owner.account, name: 'Test account' }, send)
    const bound = accountTransport(kind, account, send, link.link)
    const roots = [{ id: vault, name: vault }]
    assert.deepEqual(await json(origin, path + '/vaults', undefined, bound), { vaults: roots })
    const open = (root) =>
      new HttpProvider(
        { provider: kind, account, linkId: link.link, root, origin },
        cloudCapabilities[kind],
        send,
      )
    await assert.rejects(open('outside').health(), { status: 404 })
    const p = open(vault)
    const initial = await p.list()
    assert.equal(initial.files.length, 0)
    const data = new Blob([new Uint8Array(threshold).fill(37), '日本語'])
    const file = await p.write(filename, data, undefined, id())
    assert.equal(file.path, filename)
    assert.equal((await verifiedRead(p, file)).hash, await sha(data))
    assert.equal(remote.controls.downloads, 1)
    remote.controls.redirectDownload = true
    await assert.rejects(verifiedRead(p, file))
    assert.equal(remote.controls.followed, 0, 'Untrusted redirect was followed')
    remote.controls.redirectDownload = false
    await reboot()
    assert.equal((await profile()).name, 'Test account')
    remote.controls.expired = true
    assert.equal((await p.health()).account, account)
    assert.equal(remote.controls.renewals, 1)
    const other = new Blob(['external edit'])
    remote.external(other)
    await assert.rejects(p.write(filename, data, file, id()), { status: 412 })
    const changed = await p.list(initial.cursor)
    assert.equal(changed.files.length, 1)
    assert.equal((await verifiedRead(p, changed.files[0])).hash, await sha(other))
    remote.controls.revoked = true
    await assert.rejects(p.health(), { status: 401 })
    remote.controls.revoked = false
    await checkDisconnect(p, bound, roots, async () => true)
    await assert.rejects(p.health(), { status: 401 })
    assert.equal((await profile()).signedIn, false)
    assert.equal(remote.bytes(), other)
    console.log(
      'Verified ' +
        kind +
        ' fixture in workerd, scoped OAuth, byte recovery, redirect refusal, restart, stale write, revocation and disconnect.',
    )
  } finally {
    await worker?.dispose()
    await rm(local, { recursive: true, force: true, maxRetries: 3 })
  }
}
