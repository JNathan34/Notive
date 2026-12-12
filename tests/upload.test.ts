import { it, expect } from 'vitest'
import { Uploads, type Owner } from '../apps/server/uploads.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { id, sha } from '../packages/core/bytes.ts'
import { credentialKey, secret } from '../packages/security/secrets.ts'
import { chunkBytes, threshold, fileLimit, type Upload } from '../packages/providers/upload.ts'
import { HttpProvider, serverCapabilities } from '../packages/providers/index.ts'
import type { Transport } from '../packages/providers/http.ts'

async function fixture() {
  const db = openRegistry(':memory:')
  const key = await credentialKey(secret())
  const owner: Owner = { user: id(), account: id(), root: id(), provider: 'dropbox' }
  db.run('INSERT INTO users VALUES (?,?,NULL,?)', owner.user, 'test', Date.now())
  const bytes = new Uint8Array(threshold + 17).fill(22)
  bytes[bytes.length - 1] = 39
  const blob = new Blob([bytes])
  const spec: Upload = {
    path: 'Attachments/field.bin',
    operation: id(),
    size: blob.size,
    hash: await sha(blob),
  }
  const parts = Array.from({ length: 3 }, (_, i) => bytes.slice(i * chunkBytes, (i + 1) * chunkBytes))
  const queue = new Uploads(db, key)
  const add = async (token: string, n: number) =>
    queue.put(owner, token, n, parts[n], await sha(parts[n]))
  return { db, key, owner, spec, blob, parts, queue, add }
}
it('resumes encrypted parts after cancellation and server reconstruction without re-sending completed bytes', async () => {
  const { db, key, owner, spec, blob, parts, queue } = await fixture()
  let service = queue
  const sent: number[] = [],
    progress: number[] = []
  let accepted = 0
  const transport: Transport = async (url, init) => {
    const route = new URL(url).pathname.split('/transfers')[1]
    const [, token, action] = route.split('/')
    if (!token) return Response.json(await service.begin(owner, JSON.parse(String(init.body))))
    if (action === 'finish') {
      return Response.json(
        await service.finish(owner, token, JSON.parse(String(init.body)), async (input, data) => {
          accepted++
          expect(input.path).toBe(spec.path)
          expect(await sha(data)).toBe(spec.hash)
          return {
            id: id(),
            rev: id(),
            hash: spec.hash,
            path: spec.path,
            size: data.size,
            modified: Date.now(),
          }
        }),
      )
    }
    const part = Number(action)
    sent.push(part)
    const data = new Uint8Array(await (init.body as Blob).arrayBuffer())
    return Response.json(
      await service.put(owner, token, part, data, new Headers(init.headers).get('x-content-sha256')!),
    )
  }
  const client = () =>
    new HttpProvider(
      { provider: 'dropbox', origin: 'https://test.example', root: owner.root, account: owner.account },
      serverCapabilities,
      transport,
    )
  try {
    const ctl = new AbortController()
    await expect(
      client().write(spec.path, blob, undefined, spec.operation, {
        signal: ctl.signal,
        progress(done) {
          if (done === chunkBytes) ctl.abort()
        },
      }),
    ).rejects.toThrow()
    expect(sent).toEqual([0])
    expect(accepted).toBe(0)
    const data = db.one<{ encrypted: Uint8Array }>('SELECT encrypted FROM upload_parts')!
    expect(data.encrypted.length).toBe(parts[0].length + 16)
    expect((await sha(data.encrypted)) === (await sha(parts[0]))).toBe(false)
    service = new Uploads(db, key)
    const result = await client().write(spec.path, blob, undefined, spec.operation, {
      progress(done) {
        progress.push(done)
      },
    })
    expect(result.hash).toBe(spec.hash)
    expect(progress).toEqual([chunkBytes, 2 * chunkBytes, spec.size])
    expect(sent).toEqual([0, 1, 2])
    expect(accepted).toBe(1)
    expect(db.all('SELECT token FROM upload_parts')).toHaveLength(0)
  } finally {
    db.close()
  }
})
it('binds staged content to identity, path, expected revision and expiry before publication', async () => {
  const { db, owner, queue, spec, parts, add } = await fixture()
  let sends = 0
  const noSend = async () => {
    sends++
    throw Error('Unexpected publication')
  }
  try {
    const { token } = await queue.begin(owner, spec)
    const part = parts[0],
      digest = await sha(part)
    for (const changed of [
      { user: id() },
      { root: id() },
      { account: id() },
      { provider: 'server' as const },
    ]) {
      await expect(queue.put({ ...owner, ...changed }, token, 0, part, digest)).rejects.toThrow()
    }
    await expect(queue.put(owner, token, 0, part, '0'.repeat(64))).rejects.toThrow()
    await expect(queue.put(owner, token, 2, part, digest)).rejects.toThrow()
    await add(token, 0)
    await add(token, 0)
    expect((await queue.begin(owner, spec)).received).toEqual([0])
    await expect(queue.finish(owner, token, spec, noSend)).rejects.toThrow()
    await add(token, 1)
    await add(token, 2)
    await expect(queue.finish(owner, token, { ...spec, path: 'Other.bin' }, noSend)).rejects.toThrow()
    await expect(queue.finish(owner, token, { ...spec, id: id(), rev: id() }, noSend)).rejects.toThrow()
    db.run('UPDATE uploads SET expires=1')
    await expect(queue.finish(owner, token, spec, noSend)).rejects.toThrow()
    queue.sweep()
    expect(db.all('SELECT * FROM upload_parts')).toHaveLength(0)
    expect(sends).toBe(0)
  } finally {
    db.close()
  }
})
it('discards only corrupted temporary chunks and rejects excess staging reservations', async () => {
  const { db, owner, queue, spec, add } = await fixture()
  try {
    const { token } = await queue.begin(owner, spec)
    await add(token, 0)
    await add(token, 1)
    await add(token, 2)
    db.run("UPDATE upload_parts SET encrypted=X'0000' WHERE part=1")
    let sent = false
    await expect(
      queue.finish(owner, token, spec, async () => {
        sent = true
        throw Error('Unsafe')
      }),
    ).rejects.toThrow()
    expect(sent).toBe(false)
    expect(db.all('SELECT * FROM uploads')).toHaveLength(0)
    for (let i = 0; i < 2; i++) await queue.begin(owner, { ...spec, operation: id(), size: fileLimit })
    await expect(queue.begin(owner, spec)).rejects.toThrow()
    db.run('DELETE FROM users WHERE id=?', owner.user)
    expect(db.all('SELECT * FROM uploads')).toHaveLength(0)
  } finally {
    db.close()
  }
})
