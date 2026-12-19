import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { sha } from '../packages/core/bytes.ts'
import {
  checkBytes,
  compareVersions,
  downloadUpdate,
  latest,
  offlineUpdate,
  releaseInfo,
  releasePath,
  signedText,
  targets,
  updateFile,
  updateRoot,
  verifyRelease,
  type Installed,
  type Release,
  type SignedUpdate,
} from '../packages/security/updates.ts'

// Generated in memory. Never load an owner credential in a test or CI job.
const pair = generateKeyPairSync('rsa', { modulusLength: 3072 })
const n = Buffer.from(pair.publicKey.export({ format: 'jwk' }).n!, 'base64url').toString('hex')
const data = new TextEncoder().encode('Sample release bytes 旅')
const digest = await sha(data)
const current: Installed = { version: '0.9.9', build: 11, target: 'windows-x64' }
const release: Release = {
  ...current,
  build: 12,
  version: '0.10.0',
  sha256: digest,
  size: data.length,
  notes: 'New note tools 旅',
  delivery: 'private',
}
const signature = (message: string) =>
  sign('sha256', Buffer.from(message), pair.privateKey).toString('hex')
function record(changes: Partial<Release> = {}): SignedUpdate {
  const r = { ...release, ...changes }
  return { release: r, signature: signature(signedText(r)) }
}
const signal = new AbortController().signal
const response = (value: unknown, info: Installed = current) =>
  latest(info, n, signal, async () => Response.json(value))
const json = (value: unknown) => new File([JSON.stringify(value)], 'windows-x64.json')
const installer = new File([data], updateFile(release)!)
describe('Notive app updates', () => {
  test('accepts a standard UTF-8 signature independent of JSON ordering', async () => {
    const text = [
      'Notive update 1',
      'windows-x64',
      '0.10.0',
      '12',
      'private',
      data.length,
      digest,
      'New note tools 旅',
    ].join('\n')
    const signed = {
      signature: signature(text),
      release: Object.fromEntries(Object.entries(release).reverse()),
    }
    expect(await verifyRelease(signed, current.target, n)).toEqual(record())
    expect(compareVersions('0.10.0', '0.9.99')).toBeGreaterThan(0)
    expect(await response(signed)).toEqual({ status: 'available', item: record() })
    await expect(response({ ...signed, signature: signature(text + '\n') })).rejects.toThrow(/verified/)
  })
  test('binds each channel, forbids executable URLs and rejects ambiguous records', async () => {
    const good = record()
    await expect(response(record({ target: 'android-review' }))).rejects.toThrow()
    await expect(response({ ...good, url: 'https://untrusted.invalid/' })).rejects.toThrow()
    await expect(verifyRelease(good, current.target, 'pending')).rejects.toThrow()
    for (const altered of [
      { version: '0.11.2' },
      { build: 13 },
      { notes: 'Different' },
      { delivery: 'direct' },
      { size: data.length + 1 },
      { sha256: '0'.repeat(64) },
    ])
      await expect(response({ ...good, release: { ...release, ...altered } })).rejects.toThrow(
        /verified/,
      )
    for (const fields of [
      { build: 0 },
      { build: 2100000001 },
      { build: 5.5 },
      { notes: 'First\nSecond' },
      { notes: 'a\u202eb' },
      { notes: 'A'.repeat(361) },
      { version: '01.1.1' },
      { version: '0.1.0-beta' },
      { size: 0 },
      { size: 26214401 },
      { delivery: 'play' },
      { target: 'android-play' },
      { source: 'custom' },
      { sha256: digest.toUpperCase() },
    ])
      expect(releaseInfo.safeParse({ ...release, ...fields }).success).toBe(false)
  })
  test('refuses conflicting versions, permits rebuilds and never offers a downgrade', async () => {
    expect(await response(record({ version: current.version }))).toMatchObject({ status: 'available' })
    expect(await response(record(current))).toEqual({ status: 'current' })
    expect(await response(record({ version: '0.9.8', build: 10 }))).toEqual({ status: 'current' })
    for (const opts of [{ version: '0.9.8' }, { build: 10 }, { build: 11 }])
      await expect(response(record(opts))).rejects.toThrow()
    for (const target of targets) {
      expect(await response({ status: 'unpublished', target }, { ...current, target })).toEqual({
        status: 'unpublished',
      })
    }
    await expect(response({ status: 'unpublished', target: 'android-review' })).rejects.toThrow()
  })
  test('checks anonymous fixed endpoints without redirect, credential or referrer leakage', async () => {
    let calls = 0
    const send: typeof fetch = async (url, init) => {
      calls++
      expect(url).toBe('https://notive.plexpoint.uk/updates/v1/windows-x64.json')
      expect(init).toEqual({
        credentials: 'omit',
        cache: 'no-store',
        signal,
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      })
      return Response.json(record())
    }
    expect((await latest(current, n, signal, send)).status).toBe('available')
    expect(calls).toBe(1)
    for (const result of [
      Response.redirect('https://example.invalid/'),
      new Response('x'.repeat(16385)),
      new Response('not JSON'),
      new Response('', { status: 503 }),
    ])
      await expect(latest(current, n, signal, async () => result)).rejects.toThrow()
  })
  test('private records and packages can be verified entirely offline', async () => {
    const good = record()
    expect(await offlineUpdate(json(good), current, n)).toEqual(good)
    await expect(offlineUpdate(json(record(current)), current, n)).rejects.toThrow(/newer/)
    await expect(offlineUpdate(json(record({ delivery: 'direct' })), current, n)).rejects.toThrow()
    await expect(
      offlineUpdate(new File(['x'.repeat(16385)], 'private.json'), current, n),
    ).rejects.toThrow()
    const privateFile = (file?: File) =>
      downloadUpdate(
        good,
        current,
        n,
        signal,
        () => {},
        file,
        async () => {
          throw Error('Unexpected request')
        },
      )
    expect(await privateFile(installer)).toEqual(data)
    for (const f of [
      undefined,
      new File([data], 'bad.exe'),
      new File(['x'], installer.name),
      new File([new Uint8Array(data.length)], installer.name),
    ])
      await expect(privateFile(f)).rejects.toThrow(/matching|verified/)
    await expect(
      downloadUpdate(record(current), current, n, signal, () => {}, installer),
    ).rejects.toThrow()
    await expect(checkBytes(release, data.slice(0, -1))).rejects.toThrow()
  })
  test('download URLs come only from the application and the checked version', async () => {
    const item = record({ delivery: 'direct' })
    const expected = 'Notive_0.10.0_x64-setup.exe'
    expect(updateFile(release)).toBe(expected)
    expect(updateFile({ ...release, target: 'android-review' })).toBe('Notive-0.10.0-review.apk')
    expect(() => releasePath(release)).toThrow()
    const seen: number[] = []
    const received = await downloadUpdate(
      item,
      current,
      n,
      signal,
      (size) => seen.push(size),
      undefined,
      async (url, init) => {
        expect(url).toBe(updateRoot + '12/' + expected)
        expect(init?.credentials).toBe('omit')
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(data.slice(0, 2))
              controller.enqueue(data.slice(2))
              controller.close()
            },
          }),
        )
      },
    )
    expect(received).toEqual(data)
    expect(seen).toEqual([2, data.length])
    for (const size of [data.length - 1, data.length, data.length + 1])
      await expect(
        downloadUpdate(
          item,
          current,
          n,
          signal,
          () => {},
          undefined,
          async () => new Response(new Uint8Array(size)),
        ),
      ).rejects.toThrow(/verified/)
    const ctrl = new AbortController()
    await expect(
      downloadUpdate(
        item,
        current,
        n,
        ctrl.signal,
        () => ctrl.abort(),
        undefined,
        async () => new Response(data),
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
  test('Play records cannot distribute an APK', async () => {
    const play: Installed = { ...current, target: 'android-play' }
    const item = record({ target: play.target, delivery: 'play', size: 0, sha256: '0'.repeat(64) })
    expect(await response(item, play)).toMatchObject({ status: 'available' })
    expect(updateFile(play)).toBeUndefined()
    await expect(downloadUpdate(item, play, n, signal, () => {})).rejects.toThrow()
  })
})
