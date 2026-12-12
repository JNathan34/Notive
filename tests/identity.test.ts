import { it, expect } from 'vitest'
import { generateKeyPair, SignJWT } from 'jose'
import { validateToken, protectedResource } from '../packages/security/access-token.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { FileVault } from '../packages/storage/files.ts'
import { TestDisk } from '../packages/testing/disk.ts'
import { id } from '../packages/core/bytes.ts'
import { GrantBook } from '../apps/mcp/grants.ts'
import { scoped } from '../apps/mcp/access.ts'

const config = {
  issuer: 'https://issuer.example',
  resource: 'https://mcp.example/mcp',
  jwks: 'https://issuer.example/keys',
}
it('requires a signed access token bound to the configured issuer, audience, client and lifetime', async () => {
  const pair = await generateKeyPair('ES256')
  const other = await generateKeyPair('ES256')
  const now = Math.floor(Date.now() / 1000)
  const issue = (claims: Record<string, unknown> = {}, typ = 'at+jwt') =>
    new SignJWT({
      sub: 'subject',
      client_id: 'client1',
      scope: 'vault:mcp',
      iss: config.issuer,
      aud: config.resource,
      iat: now,
      exp: now + 300,
      jti: id(),
      ...claims,
    })
      .setProtectedHeader({ alg: 'ES256', typ })
      .sign(pair.privateKey)
  const valid = await issue()
  expect((await validateToken(valid, config, async () => pair.publicKey)).client).toBe('client1')
  expect(protectedResource(config).resource).toBe(config.resource)
  for (const claims of [
    { iss: 'https://elsewhere.example' },
    { aud: 'cloud' },
    { exp: now - 1 },
    { exp: now + 7200 },
    { scope: 'vault:other' },
    { client_id: '' },
    { sub: '' },
    { iat: now + 900 },
  ]) {
    await expect(
      validateToken(await issue(claims), config, async () => pair.publicKey),
    ).rejects.toThrow()
  }
  await expect(
    validateToken(await issue({}, 'JWT'), config, async () => pair.publicKey),
  ).rejects.toThrow()
  await expect(validateToken(valid, config, async () => other.publicKey)).rejects.toThrow()
})
it('matches the exact issuer, subject, client, owner and vault, rechecking pause and revocation', async () => {
  const db = openRegistry(':memory:'),
    root = id(),
    owner = id(),
    book = new GrantBook(db)
  try {
    db.run('INSERT INTO users VALUES (?,?,?,?)', owner, 'admin', null, Date.now())
    db.run('INSERT INTO vaults VALUES (?,?,?,?)', root, owner, 'Sample', Date.now())
    const claims = {
      issuer: config.issuer,
      client: 'codex',
      subject: 'owner-id',
      expires: Date.now() + 100000,
    }
    const disk = new TestDisk(),
      connect = (params = claims) =>
        book.connect(params, 'https://vault.example', (user, key) => new FileVault(key, user, db, disk))
    const form = { name: 'Codex', subject: claims.subject, client: claims.client, folders: ['Work'] }
    expect(() => book.add(id(), root, config.issuer, form)).toThrow()
    const grant = book.add(owner, root, config.issuer, form)
    const session = connect()
    await expect(scoped(session, 'edit')).rejects.toThrow()
    expect((await scoped(session, 'read')).scope.folders).toEqual(['Work'])
    for (const props of [
      { subject: 'other' },
      { client: 'other' },
      { issuer: 'https://other.example' },
      { expires: 1 },
    ])
      expect(() => connect({ ...claims, ...props })).toThrow()
    expect(() => book.change(id(), root, grant.id, 'revoke')).toThrow()
    book.change(owner, root, grant.id, 'pause')
    await expect(scoped(session, 'read')).rejects.toThrow()
    book.change(owner, root, grant.id, 'resume')
    const before = await scoped(session, 'read')
    book.change(owner, root, grant.id, 'revoke')
    expect(() => before.check('Work/Note.md')).toThrow()
    await expect(scoped(session, 'read')).rejects.toThrow()
    expect(() => connect()).toThrow()
  } finally {
    db.close()
  }
})
