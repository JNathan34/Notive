import { z } from 'zod'
import { pathSchema } from './access.ts'

export const scope = {
  vaultId: z.uuid().optional().describe('Required if more than one vault is authorised.'),
}
export const page = {
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).max(1000000).default(0),
}
export const note = {
  ...scope,
  id: z.uuid().describe('Stable note ID from list_notes or search_notes.'),
}
export const write = {
  ...note,
  expectedRevision: z.uuid().describe('Current revision of the note. Stale operations fail.'),
}
export const range = {
  offset: z.number().int().min(0).max(4000000).default(0),
  length: z.number().int().min(1).max(48000).default(16000),
}
// Blob encoding replaces unpaired UTF-16 surrogates. Refuse text that could
// be written differently from the exact comparison shown to the owner.
export const text = z
  .string()
  .max(64000)
  .refine((v) => v.isWellFormed())
export const tags = z
  .array(
    z
      .string()
      .min(1)
      .max(80)
      .regex(/^[\p{L}\p{N}_/-]+$/u),
  )
  .min(1)
  .max(32)
export const date = z.iso.date()
export const path = pathSchema
export const query = z.string().min(1).max(512)
export const value = z.union([
  z.string().max(4096),
  z.number().finite(),
  z.boolean(),
  z.array(z.string().max(256)).max(64),
])
export const changes = {
  archive_note: z.strictObject({ ...write }),
  trash_note: z.strictObject({ ...write }),
  update_note: z.strictObject({ ...write, text }),
  restore_note_version: z.strictObject({ ...write, versionId: z.uuid() }),
  restore_deleted_note: z.strictObject({ ...write }),
  bulk_update_notes: z.strictObject({
    ...scope,
    notes: z
      .array(z.strictObject({ id: note.id, expectedRevision: write.expectedRevision, text }))
      .min(1)
      .max(20),
  }),
  bulk_move_notes: z.strictObject({
    ...scope,
    notes: z
      .array(z.strictObject({ id: note.id, expectedRevision: write.expectedRevision, path }))
      .min(1)
      .max(20),
  }),
}
export type Change = keyof typeof changes
