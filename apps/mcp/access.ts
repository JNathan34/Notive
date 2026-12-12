import { z } from 'zod'
import { allowed, foldersOf, pathOf, inside } from '../../packages/security/paths.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { kindOf, id } from '../../packages/core/bytes.ts'
import { Catalogues, describe, noteText } from '../../packages/search/catalogue.ts'
import type { SearchIndex } from '../../packages/search/index.ts'
import type { Access, Grant, RemoteFile } from '../../packages/types/index.ts'
import { FileVault } from '../../packages/storage/files.ts'
import type { Registry } from '../../packages/storage/registry.ts'

export const permissions = z.enum([
  'search',
  'read',
  'create',
  'append',
  'edit',
  'organise',
  'archive',
  'attachments',
])
export const pathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((v) => {
    try {
      return pathOf(v) === v
    } catch {
      return false
    }
  }, 'Use a normalised vault path.')
export const folders = z
  .array(z.union([z.literal(''), pathSchema]))
  .min(1)
  .max(32)
export const grants = z.array(permissions).min(1).max(8)
export type Binding = {
  name: string
  url?: string
  service: FileVault
  current: () => Grant | undefined
}
export type Session = { bindings: Binding[]; indices: Catalogues }
export interface RequestPage {
  limit: number
  offset: number
}
export function paged<T>(items: T[], page: RequestPage) {
  const end = page.offset + page.limit
  return { items: items.slice(page.offset, end), nextOffset: items.length > end ? end : null }
}
export const denied = () => new RequestError(403, 'Access denied or resource unavailable.')
export function active(b: Binding, permission?: Access) {
  b.service.ownerCheck?.()
  const g = b.current()
  if (
    !g ||
    g.paused ||
    !Number.isFinite(g.expires) ||
    g.expires <= Date.now() ||
    g.vault !== b.service.vault ||
    (permission && !g.permissions.includes(permission))
  )
    throw denied()
  return g
}
export function requireOne(bindings: Binding[], vaultId?: string) {
  const found = vaultId
    ? bindings.find((b) => b.service.vault === vaultId)
    : bindings.length === 1
      ? bindings[0]
      : undefined
  if (!found) throw new RequestError(403, 'Select an authorised vault using vaultId.')
  return found
}
export class Context {
  binding: Binding
  files: RemoteFile[]
  private byId: Map<string, RemoteFile>
  scope: Grant
  service: FileVault
  access: Access
  cache: Catalogues
  constructor(binding: Binding, access: Access, files: RemoteFile[], cache: Catalogues) {
    this.binding = binding
    this.access = access
    this.service = binding.service
    this.scope = active(binding, access)
    this.cache = cache
    this.files = files.filter(
      (f) => this.can(f.path, access) && (kindOf(f.path) === 'note' || this.can(f.path, 'attachments')),
    )
    this.byId = new Map(this.files.map((f) => [f.id, f]))
  }
  can(path: string, access: Access) {
    return allowed(this.scope, this.service.vault, path, access)
  }
  check(path: string, access = this.access) {
    if (!allowed(active(this.binding, access), this.service.vault, path, access)) throw denied()
  }
  info(f: RemoteFile) {
    return describe(this.service.vault, f)
  }
  url(f: RemoteFile) {
    return this.binding.url
      ? this.binding.url +
          '/?vault=' +
          encodeURIComponent(this.service.vault) +
          '&note=' +
          encodeURIComponent(f.id)
      : this.info(f).source
  }
  note(id: string, revision?: string) {
    const f = this.byId.get(id)
    if (!f || kindOf(f.path) !== 'note') throw denied()
    this.check(f.path)
    if (revision !== undefined && f.rev !== revision)
      throw new RequestError(412, 'Stale revision. Retrieve the latest version before editing.')
    return f
  }
  notes(folder?: string) {
    return this.files.filter((f) => kindOf(f.path) === 'note' && (!folder || inside(f.path, folder)))
  }
  async directories() {
    const paths = new Set([
      ...(await this.service.folders()),
      ...this.files.flatMap((f) => foldersOf(f.path)),
    ])
    return [...paths].filter((p) => this.can(p, this.access)).sort()
  }
  text(f: RemoteFile) {
    this.check(f.path)
    return noteText(this.service, f)
  }
  index<T>(read: (index: SearchIndex) => T) {
    const key = JSON.stringify([this.scope.id, this.scope.folders, this.scope.permissions])
    return this.cache.get(this.service.vault, key).query(this.service, this.files, read)
  }
  descriptions(ids: Iterable<string>) {
    return [...ids].flatMap((k) => {
      const f = this.byId.get(k)
      return f ? [this.info(f)] : []
    })
  }
  async write(path: string, text: string, expected?: RemoteFile, operation = id()) {
    this.check(path)
    if (!text.isWellFormed()) throw new RequestError(400, 'Use valid Unicode text.')
    if (kindOf(path) !== 'note' || text.length > 4000000)
      throw new RequestError(413, 'Use a Markdown path and a smaller note.')
    const result = await this.service.write(path, new Blob([text]), expected, operation)
    return this.info(result)
  }
}
export async function scoped(session: Session, access: Access, vaultId?: string) {
  const source = requireOne(session.bindings, vaultId)
  const g = active(source, access)
  const { vault, owner, db, disk } = source.service
  // Capture by value before the first await. Recheck both the permissions
  // and the actual paths before committing a write or returning a result.
  const identity = (grant: Grant) => JSON.stringify([grant.id, grant.folders, grant.permissions])
  const expected = identity(g)
  const binding: Binding = {
    ...source,
    service: new FileVault(vault, owner, db, disk, 'ai:' + g.id),
    current: () => {
      const current = source.current()
      if (current && identity(current) === expected) return current
    },
  }
  // The actor-specific service must retain the host's ownership and write
  // checks, including when a queued operation finally acquires the vault.
  binding.service.ownerCheck = () => source.service.ownerCheck?.()
  binding.service.guard = () => {
    source.service.guard?.()
    active(binding, access)
  }
  const { files } = await binding.service.list()
  return new Context(binding, access, files, session.indices)
}

export interface Proposal {
  id: string
  vault: string
  grant_id: string
  tool: string
  payload: string
  time: number
  status: string
}
export const reviewLifetime = 24 * 60 * 60 * 1000
function expirePending(db: Registry, vault: string) {
  db.run(
    "UPDATE approvals SET status='expired',payload='{}' WHERE vault=? AND status='pending' AND time<?",
    vault,
    Date.now() - reviewLifetime,
  )
}
export function propose(ctx: Context, tool: string, payload: unknown) {
  const db = ctx.service.db,
    g = active(ctx.binding, ctx.access),
    text = JSON.stringify(payload)
  if (text.length > 250000) throw new RequestError(413, 'Split this proposal into smaller requests.')
  expirePending(db, g.vault)
  const count = db.one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM approvals WHERE grant_id=? AND status='pending'",
    g.id,
  )
  if ((count?.n ?? 0) >= 25) throw new RequestError(429, 'The owner must review pending changes first.')
  const token = id()
  db.run(
    'INSERT INTO approvals VALUES (?,?,?,?,?,?,?)',
    token,
    g.vault,
    g.id,
    tool,
    text,
    Date.now(),
    'pending',
  )
  return {
    status: 'pending',
    approvalId: token,
    message: 'A vault owner must review this proposal in Notive. No files were changed.',
  }
}
export function pending(db: Registry, vault: string, grantId?: string) {
  expirePending(db, vault)
  return db.all<Proposal>(
    "SELECT * FROM approvals WHERE vault=? AND (? IS NULL OR grant_id=?) AND status IN ('pending','executing','interrupted') ORDER BY time DESC LIMIT 100",
    vault,
    grantId ?? null,
    grantId ?? null,
  )
}
