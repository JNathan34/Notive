import 'fake-indexeddb/auto'
import { it, expect, vi } from 'vitest'
import { Library } from '../packages/storage/db.ts'
import { SyncEngine } from '../packages/sync/engine.ts'
import { HttpProvider, serverCapabilities } from '../packages/providers/index.ts'
import { mkdtemp, readFile, rm, writeFile, symlink, stat, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../apps/server/config.ts'
import { operationKeys } from '../apps/server/openapi.ts'
import { createServer } from '../apps/server/app.ts'
import { api, Sessions } from '../apps/server/auth.ts'
import { id, sha } from '../packages/core/bytes.ts'
import { readZip } from '../packages/storage/archive.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { NodeDisk } from '../packages/storage/disk.ts'

import { site, origin, appTransport } from './server-fixture.ts'

it('keeps an in-flight login bound to the password revision the server verified', async () => {
  const s = await site()
  const next = id() + id()
  const login = (password: string) =>
    s.app.inject({
      url: api + '/auth/login',
      method: 'POST',
      headers: s.headers,
      payload: { username: 'owner', password },
    })
  const status = (cookie: string) =>
    s.app.inject({
      url: api + '/status',
      headers: { ...s.headers, cookie },
    })
  // Pause once at issuance. The second request still uses the actual route, Argon2 and SQLite.
  const open = Sessions.prototype.open
  let rotated = 0
  let replacement = ''
  const handoff = vi.spyOn(Sessions.prototype, 'open').mockImplementationOnce(async function (
    this: Sessions,
    ...args: Parameters<Sessions['open']>
  ) {
    const changed = await s.app.inject({
      url: api + '/auth/password',
      method: 'POST',
      headers: s.auth,
      payload: { account: s.user, password: s.password, next },
    })
    rotated = changed.statusCode
    const cookie = changed.cookies[0]
    if (cookie) replacement = cookie.name + '=' + cookie.value
    return open.call(this, ...args)
  })
  try {
    const pending = await login(s.password)
    expect(rotated).toBe(200)
    expect(pending.statusCode).toBe(401)
    expect(pending.cookies.length).toBe(0)
    expect((await status(s.auth.cookie)).statusCode).toBe(401)
    expect((await status(replacement)).statusCode).toBe(200)
    expect((await login(s.password)).statusCode).toBe(401)
    expect((await login(next)).statusCode).toBe(200)
  } finally {
    handoff.mockRestore()
    await s.close()
  }
})

it('requires a setup key, rejects cross-site requests and revokes sessions across a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-setup-'))
  const conf = await config({ DATA_DIR: dir, BACKUP_INTERVAL_HOURS: '0' })
  const app = await createServer(conf)
  try {
    const headers = { 'x-folio-client': '1', origin }
    const payload = { username: 'setup', password: id(), key: 'incorrect' }
    expect(
      (await app.inject({ method: 'POST', url: api + '/setup', headers, payload })).statusCode,
    ).toBe(403)
    expect((await app.inject({ method: 'GET', url: api + '/setup', headers })).json().needsSetup).toBe(
      true,
    )
    expect((await app.inject({ method: 'GET', url: api + '/vaults', headers })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/mcp' })).statusCode).toBe(404)
  } finally {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  }
  const s = await site()
  try {
    const target = api + '/status'
    expect(
      (await s.app.inject({ url: target, headers: { ...s.auth, origin: 'https://untrusted.invalid' } }))
        .statusCode,
    ).toBe(403)
    expect((await s.app.inject({ url: target, headers: { cookie: s.auth.cookie } })).statusCode).toBe(
      403,
    )
    const again = await s.restart()
    expect((await again.inject({ url: target, headers: s.auth })).statusCode).toBe(200)
    expect(
      (await again.inject({ method: 'POST', url: api + '/auth/logout', headers: s.auth, payload: {} }))
        .statusCode,
    ).toBe(200)
    expect((await again.inject({ url: target, headers: s.auth })).statusCode).toBe(401)
    const signed = await again.inject({
      method: 'POST',
      url: api + '/auth/login',
      headers: s.headers,
      payload: { username: 'owner', password: s.password },
    })
    expect(signed.statusCode).toBe(200)
    expect(signed.cookies[0].httpOnly).toBe(true)
    expect(signed.body.includes(s.password)).toBe(false)
  } finally {
    await s.close()
  }
})

it('writes real files, protects guarded uploads and verifies recovery in a different vault', async () => {
  const s = await site()
  try {
    const vault = await s.create('Server'),
      base = api + '/vaults/' + vault
    const data = Buffer.from('---\r\ncustom: true\r\n---\r\n# Juniper 🌲\r\n')
    const headers = {
      ...s.auth,
      'content-type': 'application/octet-stream',
      'x-content-sha256': await sha(data),
    }
    const url = base + '/sync/write?path=Work%2FNote.md&operation=' + id()
    const bad = await s.app.inject({ method: 'PUT', url, headers, payload: Buffer.from('short') })
    expect(bad.statusCode).toBe(400)
    const first = await s.app.inject({ method: 'PUT', url, headers, payload: data })
    expect(first.statusCode).toBe(200)
    const file = first.json()
    expect(await readFile(join(s.settings.root, vault, 'Work', 'Note.md'), 'utf8')).toBe(
      data.toString(),
    )
    const again = await s.app.inject({ method: 'PUT', url, headers, payload: data })
    expect(again.json().rev).toBe(file.rev)
    const moved = await s.app.inject({
      method: 'POST',
      url: base + '/sync/move',
      headers: s.auth,
      payload: { file, path: 'Work/Renamed.md', operation: id() },
    })
    expect(moved.json().id).toBe(file.id)
    const stale = await s.app.inject({
      method: 'PUT',
      url: base + '/notes/' + file.id,
      headers: s.auth,
      payload: { expectedRevision: file.rev, text: 'no' },
    })
    expect(stale.statusCode).toBe(412)
    const search = await s.app.inject({ url: base + '/search?q=juniper', headers: s.auth })
    expect(search.json().items[0].path).toBe('Work/Renamed.md')
    const backup = await s.app.inject({
      method: 'POST',
      url: base + '/backups',
      headers: s.auth,
      payload: {},
    })
    expect(backup.statusCode).toBe(200)
    const snapshot = backup.json()
    const response = await s.app.inject({ url: base + '/backups/' + snapshot.id, headers: s.auth })
    expect(await sha(response.rawPayload)).toBe(snapshot.hash)
    const verified = await readZip(new Blob([new Uint8Array(response.rawPayload)]))
    expect(verified.verified).toBe(true)
    const restoreUrl = base + '/backups/' + snapshot.id + '/restore'
    const restored = await s.app.inject({
      method: 'POST',
      url: restoreUrl,
      headers: s.auth,
      payload: { name: 'Recovered' },
    })
    expect(restored.statusCode).toBe(200)
    expect(restored.json().id === vault).toBe(false)
    expect(
      await readFile(join(s.settings.root, restored.json().id, 'Work', 'Renamed.md'), 'utf8'),
    ).toBe(data.toString())
    await writeFile(join(s.settings.backups, snapshot.id + '.zip'), 'damaged')
    expect(
      (
        await s.app.inject({
          method: 'POST',
          url: restoreUrl,
          headers: s.auth,
          payload: { name: 'Damaged' },
        })
      ).statusCode,
    ).toBe(500)
    expect((await s.app.inject({ url: api + '/vaults', headers: s.auth })).json().vaults).toHaveLength(
      2,
    )
  } finally {
    await s.close()
  }
})
it('refuses a valid vault ID owned by a different account and keeps server diagnostics private', async () => {
  const s = await site()
  try {
    const db = openRegistry(join(s.settings.state, 'folio.sqlite'))
    const other = id(),
      key = id()
    try {
      db.run('INSERT INTO users VALUES (?,?,NULL,?)', other, 'second', Date.now())
      db.run('INSERT INTO vaults VALUES (?,?,?,?)', key, other, 'Unrelated', Date.now())
    } finally {
      db.close()
    }
    for (const route of ['notes', 'audit', 'graph', 'backups', 'ai', 'settings', 'health']) {
      const r = await s.app.inject({ url: api + '/vaults/' + key + '/' + route, headers: s.auth })
      expect(r.statusCode).toBe(404)
      expect(r.body.includes('Unrelated')).toBe(false)
    }
    expect((await s.app.inject({ url: api + '/status', headers: s.headers })).statusCode).toBe(401)
  } finally {
    await s.close()
  }
})
it('rejects symlinks and honours create-only semantics on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-disk-'))
  try {
    const disk = new NodeDisk(dir)
    await disk.install('Note.md', new Uint8Array([1]))
    await expect(disk.install('Note.md', new Uint8Array([2]))).rejects.toThrow()
    expect((await stat(join(dir, 'Note.md'))).size).toBe(1)
    await disk.install('Empty.md', new Uint8Array())
    expect(await disk.read('Empty.md')).toHaveLength(0)
    expect(await disk.hash('Empty.md')).toBe(await sha(''))
    await writeFile(join(dir, 'Original.md'), 'linked')
    await link(join(dir, 'Original.md'), join(dir, 'Second.md'))
    await expect(disk.hash('Original.md')).rejects.toThrow()
    await expect(disk.read('Second.md')).rejects.toThrow()
    await rm(join(dir, 'Second.md'))
    if (process.platform !== 'win32') {
      await symlink(join(dir, 'Note.md'), join(dir, 'Alias.md'))
      await expect(disk.scan()).rejects.toThrow()
      await expect(disk.read('Alias.md')).rejects.toThrow()
      await expect(disk.hash('Alias.md')).rejects.toThrow()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('completes only verified interrupted links and never replaces a different move destination', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-link-'))
  try {
    const disk = new NodeDisk(dir),
      rev = id(),
      hash = await sha('retained')
    const stage = join(dir, '.folio-' + rev + '.tmp')
    await writeFile(stage, 'retained')
    await link(stage, join(dir, 'Original.md'))
    await disk.recoverLink('Original.md', rev, hash)
    expect((await stat(join(dir, 'Original.md'))).nlink).toBe(1)
    await writeFile(join(dir, 'Occupied.md'), 'outside edit')
    await expect(disk.move('Original.md', 'Occupied.md', hash)).rejects.toThrow()
    expect(await readFile(join(dir, 'Occupied.md'), 'utf8')).toBe('outside edit')
    await link(join(dir, 'Original.md'), join(dir, 'Moved.md'))
    await expect(
      disk.recoverLink('Moved.md', id(), await sha('different'), 'Original.md'),
    ).rejects.toThrow()
    expect(await readFile(join(dir, 'Original.md'), 'utf8')).toBe('retained')
    await disk.recoverLink('Moved.md', id(), hash, 'Original.md')
    expect(await disk.stat('Original.md')).toBeUndefined()
    expect(await disk.hash('Moved.md')).toBe(hash)
    await disk.move('Moved.md', 'Folder/Next.md', hash)
    expect(await disk.hash('Folder/Next.md')).toBe(hash)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('permits credential-free discovery from the private app while isolating the MCP host', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-discovery-'))
  const host = 'mcp.example.com',
    resource = 'https://' + host + '/mcp',
    issuer = 'https://identity.example.com'
  const conf = await config({
    DATA_DIR: dir,
    PUBLIC_ORIGIN: origin,
    BACKUP_INTERVAL_HOURS: '0',
    MCP_ISSUER: issuer,
    MCP_RESOURCE: resource,
    MCP_JWKS: issuer + '/jwks',
  })
  const app = await createServer(conf)
  try {
    for (const url of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const response = await app.inject({ url, headers: { origin, host } })
      expect(response.statusCode).toBe(200)
      expect(response.headers['access-control-allow-origin']).toBe(origin)
      expect(response.headers['access-control-allow-credentials']).toBeUndefined()
      expect(response.json().resource).toBe(resource)
      expect(response.json().authorization_servers).toEqual([issuer])
      expect(
        (await app.inject({ url, headers: { host, origin: 'https://untrusted.invalid' } })).statusCode,
      ).toBe(403)
      expect((await app.inject({ url, headers: { host: 'private.example.com' } })).statusCode).toBe(403)
    }
    const challenge = await app.inject({ url: '/mcp', method: 'POST', headers: { host }, payload: {} })
    expect(challenge.statusCode).toBe(401)
    expect(challenge.headers['www-authenticate']).toContain('resource_metadata')
    expect(
      (await app.inject({ url: api + '/setup', headers: { host, origin, 'x-folio-client': '1' } }))
        .statusCode,
    ).toBe(403)
  } finally {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('resumes staged bytes across a server restart, checks vault ownership and publishes one verified file', async () => {
  const s = await site()
  try {
    const key = await s.create('Large files'),
      other = await s.create('Other vault')
    const base = api + '/vaults/' + key + '/transfers'
    const file = Buffer.alloc(4 * 1024 * 1024 + 23, 17)
    file[file.length - 1] = 11
    const spec = {
      path: 'Attachments/recording.bin',
      operation: id(),
      size: file.length,
      hash: await sha(file),
    }
    const req = { method: 'POST' as const, url: base, headers: s.auth, payload: spec }
    const begin = await s.app.inject(req)
    expect(begin.statusCode).toBe(200)
    const { token } = begin.json()
    const put = async (app: typeof s.app, part: number, root = base) => {
      const payload = file.subarray(part * 2097152, (part + 1) * 2097152)
      return app.inject({
        method: 'PUT',
        url: root + '/' + token + '/' + part,
        headers: {
          ...s.auth,
          'content-type': 'application/octet-stream',
          'x-content-sha256': await sha(payload),
        },
        payload,
      })
    }
    expect((await put(s.app, 0)).statusCode).toBe(200)
    const after = await s.restart()
    expect((await after.inject(req)).json().received).toEqual([0])
    const finish = { ...req, url: base + '/' + token + '/finish' }
    expect((await after.inject(finish)).statusCode).toBe(409)
    expect((await put(after, 1, api + '/vaults/' + other + '/transfers')).statusCode).toBe(409)
    expect((await put(after, 1)).statusCode).toBe(200)
    expect((await put(after, 2)).statusCode).toBe(200)
    const result = await after.inject(finish)
    expect(result.statusCode).toBe(200)
    expect(result.json().hash).toBe(spec.hash)
    expect(await sha(await readFile(join(s.settings.root, key, spec.path)))).toBe(spec.hash)
    expect((await after.inject(finish)).statusCode).toBe(409)
    expect(
      (await after.inject({ url: api + '/vaults/' + key + '/attachments', headers: s.auth })).json()
        .items,
    ).toHaveLength(1)
  } finally {
    await s.close()
  }
}, 60000)

it('publishes the exact versioned Fastify route set with and without OIDC', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'folio-contract-'))
  try {
    const settings = await config({
      DATA_DIR: dir,
      PUBLIC_ORIGIN: 'https://folio.example',
      BACKUP_INTERVAL_HOURS: '0',
    })
    for (const enabled of [false, true]) {
      const oidc = enabled
        ? { issuer: 'https://issuer.example', clientId: id(), clientSecret: id() }
        : undefined
      const registered: string[] = []
      const server = await createServer({ ...settings, oidc }, (method, path) =>
        registered.push(method + ' ' + path),
      )
      try {
        const expected = operationKeys().filter(
          (op) => enabled || !op.includes('/auth/oidc/') || op.endsWith('/unlink'),
        )
        expect(registered.sort()).toEqual(expected)
      } finally {
        await server.close()
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('syncs two separately signed-in IndexedDB replicas over the storage API, then preserves edits after revocation', async () => {
  const s = await site()
  const phone = new Library('phone-' + id()),
    laptop = new Library('laptop-' + id())
  try {
    const root = await s.create('Work')
    const connection = { provider: 'server' as const, origin, root, account: s.user }
    const auth = await s.app.inject({
      method: 'POST',
      url: api + '/auth/login',
      headers: s.headers,
      payload: { username: 'owner', password: s.password },
    })
    expect(auth.statusCode).toBe(200)
    const second = auth.cookies[0].name + '=' + auth.cookies[0].value
    expect(second === s.auth.cookie).toBe(false)
    let server = s.app
    const device = async (db: Library, cookie: string) => {
      const v = await db.createVault('Work', [], connection)
      const engine = new SyncEngine(
        db,
        v.id,
        new HttpProvider(
          connection,
          serverCapabilities,
          appTransport(() => server, cookie),
        ),
      )
      return {
        engine,
        v,
        note: async () => (await db.find(v.id, 'Roadmap.md'))!,
        run: () => engine.run({ manual: true }),
      }
    }
    const a = await device(phone, s.auth.cookie),
      b = await device(laptop, second)
    const base = 'first\r\n\r\nmiddle\r\n\r\nend\r\n'
    await phone.create(a.v.id, 'Roadmap', 'note', base)
    await a.run()
    await b.run()
    expect((await b.note()).text).toBe(base)
    await phone.edit(await a.note(), base.replace('first', 'today'))
    await laptop.edit(await b.note(), base.replace('end', 'later'))
    phone.close()
    await phone.open()
    server = await s.restart()
    await b.run()
    await a.run()
    await b.run()
    const merged = base.replace('first', 'today').replace('end', 'later')
    expect((await a.note()).text).toBe(merged)
    expect((await b.note()).text).toBe(merged)
    const file = join(s.settings.root, root, 'Roadmap.md')
    expect(await readFile(file, 'utf8')).toBe(merged)
    await phone.edit(await a.note(), 'today on mobile')
    await laptop.edit(await b.note(), 'today at my desk')
    await a.run()
    await b.run()
    const [conflict] = await laptop.conflicts.toArray()
    expect(conflict.text).toBe('today on mobile')
    expect(conflict.local.text).toBe('today at my desk')
    await b.engine.resolve(conflict, 'merge', 'approved by owner')
    await b.run()
    await a.run()
    expect((await a.note()).text).toBe('approved by owner')
    expect(
      (await laptop.versions(b.v.id, conflict.id)).some((v) => v.entry.text === 'today at my desk'),
    ).toBe(true)
    await writeFile(file, 'changed in an external editor')
    await a.run()
    expect((await a.note()).text).toBe('changed in an external editor')
    const signout = await server.inject({
      url: api + '/auth/revoke-all',
      method: 'POST',
      headers: s.auth,
      payload: {},
    })
    expect(signout.statusCode).toBe(200)
    const pending = await laptop.edit(await b.note(), 'pending on laptop')
    await expect(b.run()).rejects.toThrow()
    expect((await laptop.dirty.get(pending.id))?.rev).toBe(pending.rev)
    expect((await laptop.statuses.get(b.v.id))?.state).toBe('auth')
    expect(await readFile(file, 'utf8')).toBe('changed in an external editor')
  } finally {
    await phone.delete()
    await laptop.delete()
    await s.close()
  }
}, 60000)
