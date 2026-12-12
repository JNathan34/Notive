import { z } from 'zod'
import { bytes, id, decode, kindOf, sha } from '../../packages/core/bytes.ts'
import { fold, notePath, join } from '../../packages/security/paths.ts'
import { RequestError } from '../../packages/providers/http.ts'
import {
  active,
  denied,
  propose,
  reviewLifetime,
  scoped,
  type Context,
  type Proposal,
  type Session,
} from './access.ts'
import { changes, type Change } from './inputs.ts'
import type { Access, RemoteFile, ProposalReview, ReviewFile } from '../../packages/types/index.ts'
import type { FileVault } from '../../packages/storage/files.ts'
import type { Registry } from '../../packages/storage/registry.ts'

export const changeAccess: Record<Change, Access> = {
  archive_note: 'archive',
  trash_note: 'archive',
  update_note: 'edit',
  restore_note_version: 'edit',
  restore_deleted_note: 'archive',
  bulk_update_notes: 'edit',
  bulk_move_notes: 'organise',
}
type Plan = {
  label: string
  change: ReviewFile
  source?: RemoteFile
  apply: () => Promise<unknown>
}
// Recovery creates a new file ID. Use one durable FileVault operation per
// tombstone for both recovery routes, even if the new file later moves.
const recoveryPrefix = 'mcp:restore:'
const recoveryOp = (file: string, revision: string) => recoveryPrefix + file + ':' + revision
export function canRecover(db: Registry, vault: string, file: string, revision: string, path: string) {
  return (
    !db.one('SELECT 1 FROM receipts WHERE vault=? AND op=?', vault, recoveryOp(file, revision)) &&
    !db.one('SELECT 1 FROM files WHERE vault=? AND key=?', vault, fold(path))
  )
}
export function deletedNotes(db: Registry, vault: string) {
  return db.all<RemoteFile>(
    `SELECT f.* FROM files f
     WHERE f.vault=? AND f.deleted>0 AND NOT EXISTS (
       SELECT 1 FROM receipts r WHERE r.vault=f.vault AND r.op=? || f.id || ':' || f.rev
     ) ORDER BY f.deleted DESC`,
    vault,
    recoveryPrefix,
  )
}
export async function prepare(ctx: Context, tool: Change, input: unknown) {
  const args = changes[tool].parse(input)
  const service = ctx.service,
    db = service.db
  const ids = new Set<string>(),
    paths = new Set<string>()
  const planned: Plan[] = []
  const items = 'notes' in args ? args.notes : [args]
  for (const a of items) {
    if (ids.has(a.id)) throw new RequestError(400, 'One change per file is allowed in a batch.')
    ids.add(a.id)
    if (tool === 'restore_deleted_note') {
      const row = db.one<RemoteFile>(
        'SELECT * FROM files WHERE vault=? AND id=? AND deleted>0',
        service.vault,
        a.id,
      )
      if (!row || row.rev !== a.expectedRevision || kindOf(row.path) !== 'note') throw denied()
      ctx.check(row.path)
      if (!canRecover(db, service.vault, row.id, row.rev, row.path)) throw denied()
      const prior = db.one<{ prior: string }>(
        "SELECT prior FROM audits WHERE vault=? AND file=? AND action='trash' AND rev=?",
        service.vault,
        a.id,
        row.rev,
      )
      if (!prior) throw denied()
      const old = await service.version(a.id, prior.prior)
      ctx.check(old.path)
      const text = decode(new Uint8Array(await old.blob.arrayBuffer()))
      planned.push({
        label: 'Restore ' + row.path,
        change: { action: 'recover', path: row.path, after: text },
        apply: () => ctx.write(row.path, text, undefined, recoveryOp(row.id, row.rev)),
      })
      continue
    }
    const file = ctx.note(a.id, a.expectedRevision)
    if ('text' in a) {
      planned.push({
        label: 'Replace ' + file.path,
        change: { action: 'replace', path: file.path, after: a.text },
        source: file,
        apply: () => ctx.write(file.path, a.text, file),
      })
    } else if ('versionId' in a) {
      ctx.check(file.path, 'read')
      const version = await service.version(file.id, z.uuid().parse(a.versionId))
      ctx.check(version.path, 'read')
      const text = decode(new Uint8Array(await version.blob.arrayBuffer()))
      planned.push({
        label: 'Restore version of ' + file.path,
        change: { action: 'restore', path: file.path, after: text },
        source: file,
        apply: () => ctx.write(file.path, text, file),
      })
    } else if (tool === 'trash_note') {
      planned.push({
        label: 'Trash ' + file.path,
        change: { action: 'trash', path: file.path },
        source: file,
        apply: async () => {
          await service.trash(file, id())
          return { trashed: file.id }
        },
      })
    } else {
      const path = 'path' in a ? notePath(a.path) : join('Archive', file.path)
      ctx.check(path)
      if (
        paths.has(fold(path)) ||
        ctx.files.some((f) => fold(f.path) === fold(path) && f.id !== file.id)
      )
        throw new RequestError(409, 'Choose unique, unoccupied destinations.')
      paths.add(fold(path))
      planned.push({
        label: 'Move ' + file.path + ' → ' + path,
        change: { action: 'move', path: file.path, destination: path },
        apply: async () => ctx.info(await service.move(file, path, id())),
      })
    }
  }
  return planned
}
export async function submit(ctx: Context, tool: Change, input: unknown) {
  const plan = await prepare(ctx, tool, input)
  return { ...propose(ctx, tool, input), changes: plan.map((p) => p.label) }
}
export function reject(db: Registry, vault: string, token: string) {
  const row = db.one<Proposal>('SELECT * FROM approvals WHERE id=? AND vault=?', token, vault)
  if (!row || row.status !== 'pending') throw new RequestError(409, 'Proposal unavailable.')
  db.run("UPDATE approvals SET status='rejected',payload='{}' WHERE id=? AND vault=?", token, vault)
  return { status: 'rejected' }
}
// List names from the owner's registry without sending note bodies or trusting client labels.
export function proposalSummary(db: Registry, proposal: Proposal) {
  const { payload, ...metadata } = proposal
  if (!Object.hasOwn(changes, proposal.tool)) throw denied()
  const args = changes[proposal.tool as Change].parse(JSON.parse(payload))
  const items = 'notes' in args ? args.notes : [args]
  const paths = items.map(
    (a) =>
      db.one<{ path: string }>(
        'SELECT path FROM files WHERE vault=? AND id=? AND rev=?',
        proposal.vault,
        a.id,
        a.expectedRevision,
      )?.path ?? null,
  )
  return { ...metadata, paths }
}

async function checkedPlan(session: Session, db: Registry, vault: string, token: string) {
  const row = db.one<Proposal>(
    "SELECT * FROM approvals WHERE id=? AND vault=? AND status='pending'",
    token,
    vault,
  )
  if (!row || !Object.hasOwn(changes, row.tool) || row.time < Date.now() - reviewLifetime)
    throw new RequestError(409, 'Proposal expired or already reviewed.')
  const tool = row.tool as Change
  const ctx = await scoped(session, changeAccess[tool], vault)
  if (ctx.scope.id !== row.grant_id) throw denied()
  const args = changes[tool].parse(JSON.parse(row.payload))
  if (args.vaultId && args.vaultId !== vault) throw denied()
  const plan = await prepare(ctx, tool, args)
  return { plan, ctx, row }
}

async function describePlan({
  plan,
  ctx,
  row,
}: Awaited<ReturnType<typeof checkedPlan>>): Promise<ProposalReview> {
  const changes: ReviewFile[] = []
  let remaining = 4 * 1024 * 1024
  for (const step of plan) {
    remaining -= (step.source?.size ?? 0) + bytes(step.change.after ?? '').length
    if (remaining < 0)
      throw new RequestError(
        413,
        'This proposal is too large to review. Request smaller changes or edit the note directly.',
      )
    changes.push(step.source ? { ...step.change, before: await ctx.text(step.source) } : step.change)
  }
  // Bind the comparison to the exact request, owner scope, revisions and displayed content.
  const digest = await sha(
    JSON.stringify([row.vault, row.grant_id, row.id, row.tool, row.payload, changes]),
  )
  active(ctx.binding, ctx.access)
  return { changes, digest }
}

export async function previewProposal(session: Session, db: Registry, vault: string, token: string) {
  return describePlan(await checkedPlan(session, db, vault, token))
}

export async function approve(
  session: Session,
  db: Registry,
  vault: string,
  token: string,
  reviewed: string,
) {
  const prepared = await checkedPlan(session, db, vault, token)
  const { plan, ctx, row } = prepared
  if (!/^[a-f0-9]{64}$/.test(reviewed) || (await describePlan(prepared)).digest !== reviewed)
    throw new RequestError(
      409,
      'The review no longer matches. Reopen the proposal and check every change.',
    )
  db.tx(() => {
    if (
      !db.one(
        "SELECT id FROM approvals WHERE id=? AND vault=? AND grant_id=? AND tool=? AND payload=? AND status='pending' AND time>=?",
        token,
        vault,
        row.grant_id,
        row.tool,
        row.payload,
        Date.now() - reviewLifetime,
      )
    )
      throw new RequestError(409, 'Already reviewed.')
    db.run("UPDATE approvals SET status='executing' WHERE id=?", token)
  })
  const results: unknown[] = []
  try {
    for (const p of plan) {
      active(ctx.binding, ctx.access)
      results.push(await p.apply())
    }
    db.run("UPDATE approvals SET status='approved',payload='{}' WHERE id=?", token)
    return { status: 'approved', results }
  } catch {
    db.run("UPDATE approvals SET status='interrupted' WHERE id=?", token)
    throw new RequestError(
      409,
      'Stopped after ' +
        results.length +
        ' confirmed changes. Inspect history and undo any completed operations individually.',
    )
  }
}
export interface Audit {
  id: string
  actor: string
  action: string
  path: string
  file: string
  prior?: string
  rev: string
  time: number
}
export async function undo(service: FileVault, token: string) {
  z.uuid().parse(token)
  const { db, vault } = service
  const row = db.one<Audit>('SELECT * FROM audits WHERE vault=? AND id=?', vault, token)
  if (!row || !row.actor.startsWith('ai:') || !row.file) throw denied()
  const { files } = await service.list()
  const current = files.find((f) => f.id === row.file)
  if (row.action === 'trash') {
    if (
      current ||
      !row.prior ||
      !canRecover(db, vault, row.file, row.rev, row.path) ||
      !db.one(
        'SELECT id FROM files WHERE vault=? AND id=? AND deleted>0 AND rev=?',
        vault,
        row.file,
        row.rev,
      )
    )
      throw new RequestError(409, 'This item has changed.')
    const old = await service.version(row.file, row.prior)
    return service.write(old.path, old.blob, undefined, recoveryOp(row.file, row.rev))
  }
  if (!current || current.rev !== row.rev || current.path !== row.path)
    throw new RequestError(412, 'Undo blocked because a newer change exists. Review version history.')
  if (row.action === 'create') {
    await service.trash(current, id())
    return { trashed: current.id }
  }
  if (!row.prior) throw denied()
  const old = await service.version(row.file, row.prior)
  if (row.action === 'move') return service.move(current, old.path, id())
  return service.write(current.path, old.blob, current, id())
}
