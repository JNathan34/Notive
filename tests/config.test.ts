import { expect, it, afterEach } from 'vitest'
import { tmpdir } from 'node:os'
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { config } from '../apps/server/config.ts'
import { createServer } from '../apps/server/app.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { secret, seal, unseal } from '../packages/security/secrets.ts'

const disposable: string[] = []
async function fresh() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'notive-configuration-')))
  disposable.push(root)
  return root
}
afterEach(async () => {
  for (const p of disposable.splice(0)) await rm(p, { recursive: true, force: true })
})

it('keeps server secrets in separate mounted files and preserves credential decryption after restart', async () => {
  const root = await fresh()
  const input: NodeJS.ProcessEnv = {
    DATA_DIR: join(root, 'data'),
    PUBLIC_ORIGIN: 'https://notive.example',
    BACKUP_INTERVAL_HOURS: '0',
    GOOGLE_CLIENT_ID: 'app',
    DROPBOX_CLIENT_ID: 'app',
    ONEDRIVE_CLIENT_ID: 'app',
    OIDC_CLIENT_ID: 'app',
    OIDC_ISSUER: 'https://id.example',
  }
  const names = [
    'SETUP_KEY',
    'TOKEN_KEY',
    'GOOGLE_CLIENT_SECRET',
    'DROPBOX_CLIENT_SECRET',
    'ONEDRIVE_CLIENT_SECRET',
    'OIDC_CLIENT_SECRET',
  ]
  for (const name of names) {
    input[name + '_FILE'] = join(root, name)
    await writeFile(input[name + '_FILE']!, secret() + '\r\n', { mode: 0o600 })
  }
  const first = await config(input)
  const check = await seal(first.key, 'fixture', 'restart')
  expect(first.setup === (await readFile(input.SETUP_KEY_FILE!, 'utf8')).trim()).toBe(true)
  expect(
    first.oidc?.clientSecret === (await readFile(input.OIDC_CLIENT_SECRET_FILE!, 'utf8')).trim(),
  ).toBe(true)
  for (const name of ['google', 'dropbox', 'onedrive'] as const)
    expect(
      first.providers[name]?.clientSecret ===
        (await readFile(input[name.toUpperCase() + '_CLIENT_SECRET_FILE']!, 'utf8')).trim(),
    ).toBe(true)
  expect(input.TOKEN_KEY).toBeUndefined()
  await expect(stat(join(first.config, 'tokens.key'))).rejects.toMatchObject({ code: 'ENOENT' })
  const second = await config(input)
  await expect(unseal(second.key, 'fixture', check)).resolves.toBe('restart')
  for (const name of names)
    await expect(config({ ...input, [name]: secret() })).rejects.toThrow(/either/)
})
it('rejects nested and linked state paths, including names beginning with two dots', async () => {
  const root = await fresh()
  await expect(
    config({ DATA_DIR: root, CONFIG_DIR: join(root, 'vaults', '..private') }),
  ).rejects.toThrow(/non-overlapping/)
  const input = { DATA_DIR: root }
  const settings = await config(input)
  const secretPath = join(settings.root, 'private')
  await writeFile(secretPath, secret())
  await expect(config({ ...input, TOKEN_KEY_FILE: secretPath })).rejects.toThrow(/outside/)
  await link(join(settings.config, 'tokens.key'), join(root, 'extra'))
  await expect(config(input)).rejects.toThrow(/Unsafe secret/)
  const db = join(settings.state, 'folio.sqlite')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const path = db + suffix
    await link(secretPath, path)
    await expect(createServer(settings)).rejects.toThrow(/Unsafe database/)
    await rm(path)
  }
})
it('rejects corrupted setup files, stray redirects, insecure extra origins and ambiguous file values', async () => {
  const root = await fresh()
  const input = { DATA_DIR: root, PUBLIC_ORIGIN: 'https://host.example' }
  for (const url of [
    'http://host.example',
    'https://host.example/redirect',
    'https://host.example/..',
    'https://host.example?code=x',
    'https://me@host.example',
  ])
    await expect(config({ ...input, PUBLIC_ORIGIN: url })).rejects.toThrow()
  await expect(config({ ...input, ALLOWED_ORIGINS: 'http://localhost:4180' })).rejects.toThrow(/HTTPS/)
  const file = join(root, 'setup')
  for (const text of [
    '',
    secret() + '\n' + secret(),
    ' ' + secret(),
    '\u0000not a key',
    'a'.repeat(20000),
  ]) {
    await writeFile(file, text)
    await expect(config({ ...input, SETUP_KEY_FILE: file })).rejects.toThrow()
  }
  const current = await config(input)
  await writeFile(join(current.config, 'setup.key'), '1234')
  await expect(config(input)).rejects.toThrow(/setup key length/)
})
it('stops before accepting writes if a restored credential and key disagree and never replaces a missing key', async () => {
  const root = await fresh()
  const input = { DATA_DIR: root, BACKUP_INTERVAL_HOURS: '0' }
  const settings = await config(input)
  const db = openRegistry(join(settings.state, 'folio.sqlite'))
  try {
    const owner = randomUUID(),
      provider = 'google',
      account = randomUUID()
    db.run('INSERT INTO users VALUES (?,?,NULL,?)', owner, 'fixture', Date.now())
    const encrypted = await seal(
      settings.key,
      JSON.stringify(['cloud', owner, provider, account]),
      '{}',
    )
    db.run('INSERT INTO cloud VALUES (?,?,?,?)', owner, provider, account, encrypted)
  } finally {
    db.close()
  }
  await expect(createServer(await config({ ...input, TOKEN_KEY: secret() }))).rejects.toMatchObject({
    code: 'KEY_MISMATCH',
  })
  const file = join(settings.config, 'tokens.key'),
    saved = join(root, 'saved')
  await rename(file, saved)
  await expect(config(input)).rejects.toThrow()
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
  await rename(saved, file)
  const app = await createServer(await config(input))
  try {
    expect((await app.inject('/readyz')).statusCode).toBe(200)
  } finally {
    await app.close()
  }
})
it('reports an unavailable volume without leaking request or configuration details', async () => {
  const root = await fresh()
  const settings = await config({ DATA_DIR: root, BACKUP_INTERVAL_HOURS: '0' })
  const failures: unknown[] = []
  const app = await createServer(settings, undefined, (...values) => failures.push(values))
  try {
    await rename(settings.backups, join(root, 'saved'))
    const response = await app.inject('/readyz?code=private')
    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ ok: false })
    expect(failures).toEqual([['readiness', 503]])
    await mkdir(settings.backups)
    expect((await app.inject('/readyz')).statusCode).toBe(200)
  } finally {
    await app.close()
  }
})
