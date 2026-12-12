import { z } from 'zod'
import { id } from '../../packages/core/bytes.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Identity } from '../../packages/security/access-token.ts'
import type { Registry } from '../../packages/storage/registry.ts'
import type { FileVault } from '../../packages/storage/files.ts'
import { Catalogues } from '../../packages/search/catalogue.ts'
import type { Grant } from '../../packages/types/index.ts'
import { folders, grants, type Binding, type Session } from './access.ts'

const label = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}]+$/u)
export const grantInput = z.strictObject({
  name: label.max(80),
  subject: label,
  client: label,
  folders,
  permissions: grants.default(['read', 'search']),
  days: z.number().int().min(1).max(365).default(30),
})
interface Row {
  vault: string
  owner: string
  id: string
  issuer: string
  subject: string
  client: string
  name: string
  folders: string
  permissions: string
  expires: number
  activity: number | null
  paused: number
}
function unpack(row: Row): Grant {
  return {
    id: row.id,
    name: row.name,
    vault: row.vault,
    folders: folders.parse(JSON.parse(row.folders)),
    permissions: grants.parse(JSON.parse(row.permissions)),
    expires: row.expires,
    paused: !!row.paused,
  }
}
export class GrantBook {
  db: Registry
  indices = new Catalogues()
  constructor(db: Registry) {
    this.db = db
  }
  list(user: string, vault: string) {
    return this.db
      .all<Row>('SELECT * FROM grants WHERE owner=? AND vault=? ORDER BY name', user, vault)
      .map((row) => ({
        ...unpack(row),
        client: row.client,
        subject: row.subject,
        activity: row.activity,
        issuer: row.issuer,
      }))
  }
  add(user: string, vault: string, issuer: string, raw: unknown) {
    const input = grantInput.parse(raw)
    if (!this.db.one('SELECT id FROM vaults WHERE id=? AND owner=?', vault, user))
      throw new RequestError(404, 'Vault unavailable.')
    if (
      this.db.one(
        'SELECT id FROM grants WHERE issuer=? AND subject=? AND client=? AND vault=?',
        issuer,
        input.subject,
        input.client,
        vault,
      )
    )
      throw new RequestError(
        409,
        'This client already has a grant. Revoke it to replace its permissions.',
      )
    const token = id()
    this.db.run(
      'INSERT INTO grants VALUES (?,?,?,?,?,?,?,?,?,0,?,NULL)',
      token,
      user,
      vault,
      issuer,
      input.subject,
      input.client,
      input.name,
      JSON.stringify(input.folders),
      JSON.stringify(input.permissions),
      Date.now() + input.days * 86400000,
    )
    return { id: token }
  }
  change(user: string, vault: string, token: string, action: 'revoke' | 'pause' | 'resume') {
    if (!this.db.one('SELECT id FROM grants WHERE id=? AND owner=? AND vault=?', token, user, vault))
      throw new RequestError(404, 'Grant unavailable.')
    this.db.tx(() => {
      if (action === 'revoke') {
        this.db.run(
          "UPDATE approvals SET status='revoked',payload='{}' WHERE grant_id=? AND status='pending'",
          token,
        )
        this.db.run('DELETE FROM grants WHERE id=? AND owner=? AND vault=?', token, user, vault)
      } else
        this.db.run(
          'UPDATE grants SET paused=? WHERE id=? AND owner=? AND vault=?',
          action === 'pause' ? 1 : 0,
          token,
          user,
          vault,
        )
    })
    this.indices.clear()
    return { ok: true }
  }
  private bind(row: Row, service: FileVault, name: string, url: string, expires: number): Binding {
    const current = () => {
      const now = this.db.one<Row>(
        'SELECT * FROM grants WHERE id=? AND issuer=? AND subject=? AND client=? AND vault=? AND owner=?',
        row.id,
        row.issuer,
        row.subject,
        row.client,
        service.vault,
        service.owner,
      )
      if (!now) return
      return { ...unpack(now), expires: Math.min(now.expires, expires) }
    }
    return { current, name, url, service }
  }
  review(owner: string, service: FileVault, url: string): Session {
    const rows = this.db.all<Row>(
      'SELECT * FROM grants WHERE owner=? AND vault=?',
      owner,
      service.vault,
    )
    return {
      bindings: rows.map((r) => this.bind(r, service, 'Review', url, Number.MAX_SAFE_INTEGER)),
      indices: this.indices,
    }
  }
  connect(identity: Identity, url: string, open: (owner: string, vault: string) => FileVault): Session {
    if (identity.expires <= Date.now()) throw new RequestError(401, 'Token expired.')
    const rows = this.db.all<Row & { vault_name: string }>(
      'SELECT g.*,v.name AS vault_name FROM grants g JOIN vaults v ON v.id=g.vault AND g.owner=v.owner WHERE g.issuer=? AND g.subject=? AND g.client=? AND g.paused=0 AND g.expires>? ORDER BY g.id LIMIT 100',
      identity.issuer,
      identity.subject,
      identity.client,
      Date.now(),
    )
    if (!rows.length)
      throw new RequestError(403, 'No active grant. Request access from the owner in AI Connections.')
    const bindings = rows.map((row) => {
      this.db.run('UPDATE grants SET activity=? WHERE id=?', Date.now(), row.id)
      return this.bind(row, open(row.owner, row.vault), row.vault_name, url, identity.expires)
    })
    return { bindings, indices: this.indices }
  }
}
