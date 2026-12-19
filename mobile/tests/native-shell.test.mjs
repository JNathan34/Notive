import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const script = await readFile(new URL('../shell/native-shell.js', import.meta.url), 'utf8')

function load(platform, handler, custom = {}, plugin = 'VaultDevice') {
  const events = new EventTarget()
  const window = Object.assign(events, {
    Capacitor: {
      getPlatform: () => platform,
      nativePromise: (name, method, options) => {
        assert.equal(name, plugin)
        return handler(method, options)
      },
    },
  })
  window.top = window
  const location = { host: 'notive.localhost', protocol: platform === 'ios' ? 'capacitor:' : 'https:' }
  const document = { documentElement: { dataset: {} } }
  runInNewContext(script, {
    window,
    location,
    document,
    TextEncoder,
    Blob,
    btoa,
    URL,
    Event,
    DOMException,
    ...custom,
  })
  return window
}

test('private Android updates send ordered bounded chunks and cancel incomplete transfers', async () => {
  const total = 390 * 1024
  const bytes = Uint8Array.from({ length: total }, (_, i) => i % 251)
  const chunks = []
  let received = 0
  let stop = false
  let cancelled = 0
  const m = load(
    'android',
    async (method, options) => {
      switch (method) {
        case 'updateInfo':
          return { target: 'android-review' }
        case 'begin':
          assert.equal(options.record, 'record')
          assert.equal(options.signature, 'signature')
          received = 0
          return { id: 'job' }
        case 'append': {
          if (stop) throw Error('Disk full')
          assert.equal(options.id, 'job')
          assert.equal(options.offset, received)
          const chunk = Buffer.from(options.data, 'base64')
          assert(chunk.length <= 192 * 1024)
          chunks.push(chunk)
          received += chunk.length
          return
        }
        case 'finish':
          assert.equal(received, total)
          assert.equal(options.id, 'job')
          return { status: 'opened' }
        case 'cancel':
          assert.equal(options.id, 'job')
          cancelled++
          return
        default:
          assert.fail('unexpected operation')
      }
    },
    { Uint8Array },
    'AppUpdates',
  ).NotiveMobile
  assert.equal((await m.updateInfo()).target, 'android-review')
  await assert.rejects(m.applyUpdate('record', 'signature', new Uint8Array()), /Invalid/)
  assert.equal(await m.applyUpdate('record', 'signature', bytes), 'opened')
  assert.equal(chunks.length, 3)
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes))
  stop = true
  await assert.rejects(m.applyUpdate('record', 'signature', bytes), /Disk full/)
  assert.equal(cancelled, 1)
})

test('foreign origins, frames and non-native access are refused', () => {
  assert.throws(() => load('browser', null))
  assert.throws(() => load('android', null, { location: { host: 'untrusted', protocol: 'https:' } }))
  assert.throws(() => load('ios', null, { location: { host: 'notive.localhost', protocol: 'https:' } }))
  const window = { top: {}, Capacitor: { getPlatform: () => 'android' } }
  assert.throws(() => load('android', null, { window }))
})

test('only the canonical HTTPS pairing URL reaches the browser', async () => {
  const captured = []
  const { NotiveMobile: mobile } = load('ios', async (method, options) =>
    captured.push([method, options.url]),
  )
  const origin = 'https://vault.example:4412'
  const proof = 'A1_-'.repeat(10)
  const page = origin + '/pair/#' + proof
  for (const value of [
    'http://vault.example',
    'https://vault.example/',
    'https://user@vault.example',
    'https://vault.example:443',
    'https://vault.example:0',
    'https://vault.example?x',
    'https://vault.example.',
    'https://notive.localhost',
    'https://tauri.localhost',
    'https://host_name.example',
    'https://[0:0:0:0:0:0:0:1]',
    'https://vault.example#data',
    'https://vault.example/path',
    'file:///index.html',
    'https://127.1',
    'https://0x7f000001',
  ]) {
    await assert.rejects(mobile.openExternal(value + '/pair/#' + proof))
    await assert.rejects(mobile.getSession(value))
    await assert.rejects(mobile.setSession(value, null))
  }
  for (const bad of [
    page + '?foo',
    page + '#other',
    page + '\n',
    page + '/etc',
    page.replace('#', '?k=3#'),
    page.replace(proof, 'short'),
    page.replace('pair', 'other'),
    page.replace('pair', 'path/../pair'),
  ])
    await assert.rejects(mobile.openExternal(bad))
  assert.equal(captured.length, 0)
  await mobile.openExternal(page)
  assert.deepEqual(captured, [['openExternal', page]])
})

for (const platform of ['android', 'ios']) {
  test(platform + ' bridge reads and deletes only the selected session', async () => {
    const sessions = new Map()
    const window = load(platform, async (method, { origin, token }) => {
      if (method === 'setSession') {
        if (token == null) sessions.delete(origin)
        else sessions.set(origin, token)
      } else if (method === 'getSession') return { token: sessions.get(origin) }
      else assert.fail(method)
    })
    const mobile = window.NotiveMobile
    assert.equal(mobile.platform, platform)
    assert.ok(Object.isFrozen(mobile))
    const origin = 'https://vault.example'
    const session = 'A1_-'.repeat(10) + 'xyz'
    await assert.rejects(mobile.setSession(origin, ''))
    await assert.rejects(mobile.setSession(origin, session.slice(1)))
    await assert.rejects(mobile.setSession(origin, session + 'x'))
    await assert.rejects(mobile.setSession(origin, undefined))
    await mobile.setSession(origin, session)
    assert.equal(await mobile.getSession(origin), session)
    assert.equal(await mobile.getSession('https://other.example'), null)
    await mobile.setSession(origin, null)
    assert.equal(await mobile.getSession(origin), null)
    let resumed = false
    window.addEventListener('focus', () => (resumed = true))
    window.dispatchEvent(new Event('notive-resume'))
    assert.ok(resumed)
  })

  test(platform + ' export preserves arbitrary bytes in bounded ordered chunks', async () => {
    const input = Buffer.alloc(4 * 192 * 1024 + 17)
    for (let i = 0; i < input.length; i++) input[i] = i % 256
    const parts = []
    const { NotiveMobile: mobile } = load(platform, async (method, options) => {
      if (method === 'exportStart') {
        assert.equal(options.name, '朝_é_notes.zip'.normalize('NFC'))
        assert.equal(options.size, input.length)
        return { id: 'temporary' }
      }
      assert.equal(options.id, 'temporary')
      if (method === 'exportChunk') {
        const bytes = Buffer.from(options.data, 'base64')
        assert.equal(options.offset, parts.length * 192 * 1024)
        assert.ok(bytes.length <= 192 * 1024)
        parts.push(bytes)
      } else if (method === 'exportFinish') assert.deepEqual(Buffer.concat(parts), input)
      else assert.fail(method)
    })
    await mobile.save(new Blob([input]), '朝/é:notes.zip')
    assert.equal(parts.length, 5)
  })
}

test('interruption, cancellation and empty exports have distinct outcomes', async () => {
  const events = []
  const { NotiveMobile: mobile } = load('android', async (method) => {
    events.push(method)
    if (method === 'exportStart') return { id: 'one' }
    if (method === 'exportChunk') throw Error('Out of space')
    if (method === 'exportFinish') throw Object.assign(Error('Cancelled'), { code: 'CANCELLED' })
  })
  await assert.rejects(mobile.save(new Blob(['abc']), 'one.md'), /Out of space/)
  assert.deepEqual(events, ['exportStart', 'exportChunk', 'exportCancel'])
  events.length = 0
  await assert.rejects(mobile.save(new Blob([]), 'empty.md'), { name: 'AbortError' })
  assert.deepEqual(events, ['exportStart', 'exportFinish', 'exportCancel'])
})

test('Android Back protects pending edits, changed forms and an open export', async () => {
  let busy = false
  let active
  let closed = 0
  const document = {
    documentElement: { dataset: {} },
    querySelector: (selector) => selector.includes('data-native-pending') && busy,
    querySelectorAll: () => (active ? [active] : []),
  }
  const picker = Promise.withResolvers()
  const window = load(
    'android',
    async (method) => {
      if (method === 'exportStart') return { id: 'review' }
      if (method === 'exportFinish') return picker.promise
    },
    { document },
  )
  const back = () => window.dispatchEvent(new Event('notive-back', { cancelable: true }))
  assert.equal(back(), true)
  busy = true
  assert.equal(back(), false)
  busy = false
  active = Object.assign(new EventTarget(), { querySelector: () => null })
  active.addEventListener('cancel', () => {
    closed++
  })
  assert.equal(back(), false)
  assert.equal(closed, 1)
  window.closest = () => active
  window.dispatchEvent(new Event('input'))
  assert.equal(back(), false)
  assert.equal(closed, 1)
  active = undefined
  const saving = window.NotiveMobile.save(new Blob([]), 'blank.md')
  assert.equal(back(), false)
  await assert.rejects(window.NotiveMobile.save(new Blob([]), 'another.md'), /previous export/)
  picker.resolve()
  await saving
  assert.equal(back(), true)
})
