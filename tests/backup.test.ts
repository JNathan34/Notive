import { expect, it } from 'vitest'
import { CloudBackup } from '../apps/server/cloud-backup.ts'
import type { Sessions } from '../apps/server/auth.ts'
import type { Backups } from '../apps/server/backups.ts'
import type { Broker } from '../apps/server/oauth.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { MemoryProvider } from '../packages/testing/provider.ts'
import { sha, bytes, id } from '../packages/core/bytes.ts'

async function run(test: (s: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const context = await fixture()
  try {
    await test(context)
  } finally {
    context.db.close()
  }
}
async function fixture() {
  const db = openRegistry(':memory:'),
    user = id(),
    vault = id(),
    account = id()
  db.run('INSERT INTO users VALUES (?,?,?,?)', user, 'test', 'unused', 0)
  db.run('INSERT INTO vaults VALUES (?,?,?,?)', vault, user, 'A', 0)
  db.run('INSERT INTO cloud VALUES (?,?,?,?)', user, 'dropbox', account, 'not a credential')
  const store = new MemoryProvider()
  store.account = account
  const folders: string[] = []
  const broker = {
    account: (provider: string, owner: string) => {
      if (provider !== 'dropbox' || owner !== user) throw Error('Wrong owner')
      return {
        create: async (name: string) => {
          folders.push(name)
          return { id: 'target', name }
        },
        open: async (key: string) => {
          if (key !== 'target') throw Error('Wrong root')
          return store
        },
      }
    },
  }
  const data = bytes('verified snapshot bytes')
  const source = { vault, id: id(), created: Date.now(), hash: await sha(data), size: data.length }
  const check = (u: string, v: string) => {
    if (u !== user || v !== vault) throw Error('Denied')
  }
  const backups = {
    vaults: { find: check },
    read: async (u: string, v: string) => {
      check(u, v)
      return data
    },
  }
  const sessions = { db, conf: { providers: { dropbox: {} } } }
  const client = new CloudBackup(
    sessions as unknown as Sessions,
    broker as unknown as Broker,
    backups as unknown as Backups,
  )
  const send = () => client.send(user, source, 'dropbox', account)
  const status = () => client.list(user, vault)[0]
  return { db, client, user, account, vault, folders, source, send, status, store }
}
it('recovers a lost backup reply by verifying the original upload without overwriting it', () =>
  run(async (s) => {
    s.store.interrupt = 'response'
    await expect(s.send()).rejects.toThrow()
    expect(s.store.writes).toBe(1)
    expect(s.status().status).toBe('failed')
    s.store.interrupt = undefined
    expect((await s.send())?.verified).toBe(true)
    expect(s.status().status).toBe('verified')
    expect(s.store.writes).toBe(1)
    expect(s.folders).toEqual(['Notive Backups ' + s.vault])
    expect(s.db.all('SELECT source FROM backup_copies')).toHaveLength(1)
  }))
it('rejects different accounts, corrupted downloads and unexpected replacement of a backup', () =>
  run(async (s) => {
    await expect(s.client.send('other', s.source, 'dropbox', s.account)).rejects.toThrow()
    await expect(s.client.send(s.user, s.source, 'dropbox', 'other')).rejects.toThrow()
    expect(s.folders).toHaveLength(0)
    s.store.interrupt = 'corrupt'
    await expect(s.send()).rejects.toThrow()
    expect(s.db.all('SELECT * FROM backup_copies')).toHaveLength(0)
    s.store.interrupt = undefined
    const [file] = [...s.store.objects.values()]
    await s.store.write(file.meta.path, new Blob(['replacement']), file.meta)
    await expect(s.send()).rejects.toThrow()
    expect(s.store.writes).toBe(2)
    expect(s.status().status).toBe('failed')
  }))
it('copies only after opt-in and keeps prior archives when automatic copying is disabled', () =>
  run(async (s) => {
    await s.client.onSnapshot(s.user, s.source)
    expect(s.store.objects.size).toBe(0)
    await s.client.configure(s.user, s.vault, 'dropbox', s.account, true)
    await s.client.onSnapshot(s.user, s.source)
    expect(s.store.objects.size).toBe(1)
    expect(s.status().enabled).toBe(true)
    await s.client.configure(s.user, s.vault, 'dropbox', s.account, false)
    await s.client.onSnapshot(s.user, { ...s.source, id: id() })
    expect(s.store.objects.size).toBe(1)
    await expect(
      s.client.send(s.user, { ...s.source, size: 100 * 1024 * 1024 }, 'dropbox', s.account),
    ).rejects.toThrow()
    expect(s.status().status).toBe('too large')
  }))
