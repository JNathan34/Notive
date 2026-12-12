import { readFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

const phase = process.argv[2]
assert.ok(['setup', 'restart', 'restore', 'rollback'].includes(phase))
const key = (await readFile('/data/config/setup.key', 'utf8')).trim()
const digest = (value) => createHash('sha256').update(value).digest('hex')
const username = 'drill'
const password = digest('isolated container fixture' + key)
const text = '\uFEFF---\r\nodd: [a, b]\r\n---\r\n# Stadt 🌱\r\n'
const binary = Buffer.from([0, 127, 255, 42, 3])
let cookie
async function call(path, body, extra = {}, expectRevoked = false) {
  const response = await fetch('http://127.0.0.1:4180/api/v1' + path, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    ...extra,
    headers: {
      origin: 'http://localhost:4180',
      'x-folio-client': '1',
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...extra.headers,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (expectRevoked) {
    assert.equal(response.status, 401)
    assert.equal(response.headers.has('set-cookie'), false)
    await response.body?.cancel()
    return
  }
  if (!response.ok) throw Error('Fixture request failed in ' + phase + ' (' + response.status + ').')
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
  return response.headers.get('content-type')?.includes('application/json')
    ? response.json()
    : Buffer.from(await response.arrayBuffer())
}
assert.equal((await call('/setup')).needsSetup, phase === 'setup')
if (phase === 'setup') {
  const first = digest('temporary container fixture' + key)
  const { user } = await call('/setup', { key, username, password: first })
  const initialCookie = cookie
  assert.ok(initialCookie && user)
  await call('/auth/password', { account: user, password: first, next: password })
  assert.ok(cookie && cookie !== initialCookie)
  await call('/vaults', undefined, { headers: { cookie: initialCookie } }, true)
  await call('/auth/login', { username, password: first }, { headers: { cookie: '' } }, true)
  console.log('Verified password change and rejection of the earlier session and credential.')
  const root = '/vaults/' + (await call('/vaults', { name: 'Ångström' })).id
  await call(root + '/notes', { path: 'Prüfung.md', text })
  const path = new URLSearchParams({ path: 'Media/零.bin', operation: randomUUID() })
  await call(root + '/sync/write?' + path, undefined, {
    method: 'PUT',
    body: binary,
    headers: {
      'content-type': 'application/octet-stream',
      'x-content-sha256': digest(binary),
    },
  })
  await call(root + '/backups', {})
} else await call('/auth/login', { username, password })
const { vaults } = await call('/vaults')
assert.equal(vaults.length, 1)
const root = '/vaults/' + vaults[0].id
const verify = async (prefix) => {
  const files = (await call(prefix + '/sync/list', {})).files
  assert.equal(files.length, 2)
  for (const file of files) {
    const bytes = await call(prefix + '/sync/read', { file })
    assert.ok(bytes.equals(file.path === 'Prüfung.md' ? Buffer.from(text) : binary))
  }
}
await verify(root)
const [copy] = (await call(root + '/backups')).items
assert.ok(copy?.id)
const backup = root + '/backups/' + copy.id
assert.equal(digest(await call(backup)), copy.hash)
if (phase === 'restore') {
  const restored = await call(backup + '/restore', { name: 'Recovered' })
  assert.notEqual(restored.id, vaults[0].id)
  await verify('/vaults/' + restored.id)
  await verify(root)
}
console.log(phase + ' passed with a byte-checked note, attachment and ZIP.')
