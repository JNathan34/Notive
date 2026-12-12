import { z } from 'zod'
import { id } from '../../packages/core/bytes.ts'
import type { Registry } from '../../packages/storage/registry.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { invalid } from './protocol.ts'

export const username = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N}_.@-]+$/u)
export const newPassword = z.string().min(12).max(1024)
export const removal = z.strictObject({
  account: z.uuid(),
  confirmation: z.literal('DELETE ACCOUNT'),
  password: z.string().max(1024).optional(),
  vaults: z.array(z.uuid()).max(1000),
  successor: z
    .strictObject({ username, password: newPassword, confirm: z.literal('TRANSFER ALL VAULTS') })
    .optional(),
})
export function accountInfo(db: Registry, user: string, session: string) {
  const row = db.one<{ username: string; password: string | null; authenticated: number }>(
    'SELECT u.username,u.password,s.authenticated FROM users u JOIN sessions s ON s.user=u.id WHERE u.id=? AND s.digest=? AND s.expires>?',
    user,
    session,
    Date.now(),
  )
  if (!row) throw invalid()
  const vaults = db.all<{ id: string; name: string }>(
    'SELECT id,name FROM vaults WHERE owner=? ORDER BY id',
    user,
  )
  const providers = db.all<{ provider: string; account: string }>(
    'SELECT provider,account FROM cloud WHERE user=?',
    user,
  )
  return {
    id: user,
    mode: row.password ? 'local' : 'cloud',
    username: row.password ? row.username : undefined,
    freshUntil: row.authenticated + 5 * 60000,
    providers,
    vaults,
  }
}

// Call only after checking the password outside the transaction. Repeat the
// account, session, credential and complete ownership checks with a write lock.
export function removeAccount(
  db: Registry,
  user: string,
  session: string,
  input: z.infer<typeof removal>,
  expectedPassword: string | null,
  successorHash?: string,
) {
  return db.tx(() => {
    const current = accountInfo(db, user, session)
    const stored = db.one<{ password: string | null }>('SELECT password FROM users WHERE id=?', user)
    if (user !== input.account || !stored || expectedPassword !== stored.password) throw invalid(403)
    if (current.mode === 'cloud' && current.freshUntil < Date.now())
      throw new RequestError(403, 'Sign in again, then confirm account deletion within five minutes.')
    const vaults = current.vaults.map((v) => v.id)
    if (JSON.stringify(vaults) !== JSON.stringify([...input.vaults].sort()))
      throw new RequestError(409, 'The server vault list changed. Review it again.')
    if (vaults.length) {
      if (current.mode !== 'local' || !input.successor || !successorHash)
        throw new RequestError(409, 'Assign a new owner for all server vaults.')
      if (db.one('SELECT id FROM users WHERE username=?', input.successor.username))
        throw new RequestError(409, 'Choose an unused administrator username.')
      const successor = id()
      db.run(
        'INSERT INTO users VALUES (?,?,?,?)',
        successor,
        input.successor.username,
        successorHash,
        Date.now(),
      )
      db.run('DELETE FROM backup_copies WHERE vault IN (SELECT id FROM vaults WHERE owner=?)', user)
      db.run('DELETE FROM backup_targets WHERE vault IN (SELECT id FROM vaults WHERE owner=?)', user)
      db.run('UPDATE vaults SET owner=? WHERE owner=?', successor, user)
    } else if (input.successor) throw invalid(400)
    db.run(
      "UPDATE approvals SET status='revoked',payload='{}' WHERE grant_id IN (SELECT id FROM grants WHERE owner=?) AND status='pending'",
      user,
    )
    db.run('DELETE FROM grants WHERE owner=?', user)
    db.run('DELETE FROM auth_states WHERE user=?', user)
    // Foreign keys remove sessions and encrypted credentials. No provider or
    // filesystem delete operation is issued. Vault history remains with its owner.
    db.run('DELETE FROM users WHERE id=?', user)
    return { ok: true, transferred: vaults.length }
  })
}
