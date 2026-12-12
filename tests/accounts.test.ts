import { expect, it } from 'vitest'
import { id } from '../packages/core/bytes.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { accountInfo, removal, removeAccount } from '../apps/server/accounts.ts'

function fixture(local = true) {
  const db = openRegistry(':memory:'),
    user = id(),
    session = id(),
    vault = id(),
    password = local ? id() : null
  db.run('INSERT INTO users VALUES (?,?,?,?)', user, 'First', password, Date.now())
  db.run('INSERT INTO sessions VALUES (?,?,?,?)', session, user, Date.now() + 600000, Date.now())
  db.run('INSERT INTO cloud VALUES (?,?,?,?)', user, 'google', 'account', id())
  if (local) db.run('INSERT INTO vaults VALUES (?,?,?,?)', vault, user, 'Private', Date.now())
  const data = removal.parse({
    account: user,
    confirmation: 'DELETE ACCOUNT',
    vaults: local ? [vault] : [],
  })
  return { db, user, session, vault, password, data }
}
it('requires a recent matching cloud identity and erases local credential and session records', () => {
  const { db, user, session, data } = fixture(false)
  try {
    expect(accountInfo(db, user, session).mode).toBe('cloud')
    expect(() => removeAccount(db, user, session, { ...data, account: id() }, null)).toThrow()
    db.run('UPDATE sessions SET authenticated=0')
    expect(() => removeAccount(db, user, session, data, null)).toThrow()
    db.run('UPDATE sessions SET authenticated=?', Date.now())
    expect(removeAccount(db, user, session, data, null).ok).toBe(true)
    for (const table of ['users', 'cloud', 'sessions'])
      expect(db.all('SELECT * FROM ' + table)).toHaveLength(0)
  } finally {
    db.close()
  }
})
it('locks the exact ownership set, revokes approvals and transfers vaults without touching history', () => {
  const { db, user, session, data, password, vault } = fixture()
  try {
    const grant = id(),
      audit = id()
    db.run(
      'INSERT INTO grants VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)',
      grant,
      user,
      vault,
      'issuer',
      'subject',
      'client',
      'name',
      '[]',
      '[]',
      0,
      Date.now() + 5000,
    )
    db.run(
      'INSERT INTO approvals VALUES (?,?,?,?,?,?,?)',
      id(),
      vault,
      grant,
      'trash_note',
      'private body',
      Date.now(),
      'pending',
    )
    db.run(
      'INSERT INTO audits VALUES (?,?,?,?,?,?,?,?,?)',
      audit,
      vault,
      'ai:' + grant,
      'create',
      'Note.md',
      id(),
      null,
      id(),
      Date.now(),
    )
    const update = removal.parse({
      ...data,
      successor: { username: 'Next', password: id(), confirm: 'TRANSFER ALL VAULTS' },
    })
    expect(() => removeAccount(db, user, session, data, password)).toThrow()
    expect(() => removeAccount(db, user, session, update, id(), id())).toThrow()
    const added = id()
    db.run('INSERT INTO vaults VALUES (?,?,?,?)', added, user, 'Additional', Date.now())
    expect(() => removeAccount(db, user, session, update, password, id())).toThrow()
    expect(db.all('SELECT * FROM users')).toHaveLength(1)
    expect(db.all('SELECT * FROM grants')).toHaveLength(1)
    update.vaults.push(added)
    expect(removeAccount(db, user, session, update, password, id()).transferred).toBe(2)
    const next = db.one<{ id: string }>('SELECT id FROM users WHERE username=?', 'Next')!
    expect(db.all('SELECT * FROM vaults WHERE owner=?', next.id)).toHaveLength(2)
    expect(db.all('SELECT * FROM grants')).toHaveLength(0)
    expect(db.one<{ payload: string }>('SELECT payload FROM approvals')?.payload).toBe('{}')
    expect(db.one<{ id: string }>('SELECT id FROM audits')?.id).toBe(audit)
    expect(() => accountInfo(db, user, session)).toThrow()
  } finally {
    db.close()
  }
})
