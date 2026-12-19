import { z } from 'zod'
import { notePath, segment, pathOf } from '../../packages/security/paths.ts'
import { username, newPassword } from './accounts.ts'

// The server parses with these validators. The HTTP reference emits the input
// side only, so normalization and authorization remain server responsibilities.
export const cloudKind = z.enum(['google', 'onedrive', 'dropbox'])
const deviceKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const deviceTarget = z.strictObject({
  provider: z.enum(['server', 'google', 'dropbox', 'onedrive', 'account']),
})
export const deviceStart = deviceTarget.extend({ expectedUser: z.uuid().optional() })
export const deviceDetails = z.strictObject({ ticket: deviceKey })
export const deviceApprove = deviceTarget.extend({
  ticket: deviceKey,
  code: z.string().regex(/^\d{8}$/),
  confirm: z.literal(true),
})
export const devicePoll = deviceDetails.extend({ proof: deviceKey, cancel: z.boolean().optional() })
export const login = z.strictObject({ username, password: z.string().min(1).max(1024) })
export const first = login.extend({ key: z.string().max(200), password: newPassword })

export const changePassword = z.strictObject({
  account: z.uuid(),
  password: z.string().max(1024),
  next: newPassword,
})
const link = z.strictObject({ mode: z.literal('link'), password: z.string().min(1).max(1024) })
export const start = z.union([link, z.strictObject({ mode: z.literal('login') })])

export const unlink = z.strictObject({ password: z.string().min(1).max(1024) })
export const consent = z.strictObject({
  returnOrigin: z.string(),
  renew: z.boolean().optional(),
  purpose: z.enum(['vault', 'backup']).default('vault'),
})
export const cloudFolder = z.strictObject({ name: z.string().min(1).max(180) })

export const page = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
})
export const named = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .transform((value, ctx) => {
      try {
        return segment(value)
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid vault name.' })
        return z.NEVER
      }
    }),
})
const validNote = z
  .string()
  .max(1024)
  .transform((value, ctx) => {
    try {
      return notePath(value)
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid note name.' })
      return z.NEVER
    }
  })

const note = z.string().max(1000000)
export const createNote = z.strictObject({ path: validNote, text: note })
export const replaceNote = z.strictObject({ expectedRevision: z.uuid(), text: note })
export const search = page.extend({ q: z.string().min(1).max(512) })
export const empty = z.strictObject({})
export const choice = z.strictObject({ provider: cloudKind, account: z.string().min(1).max(1024) })
export const destination = choice.extend({ enabled: z.boolean() })
export const decision = z.union([
  z.strictObject({ action: z.enum(['preview', 'reject']) }),
  z.strictObject({ action: z.literal('approve'), digest: z.string().regex(/^[a-f0-9]{64}$/) }),
])
export const state = z.strictObject({ action: z.enum(['pause', 'resume', 'revoke']) })

export const confirmation = z.strictObject({ confirm: z.literal(true) })

export const validPath = z
  .string()
  .min(1)
  .max(1024)
  .transform((value, ctx) => {
    try {
      return pathOf(value)
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Unsupported file path.' })
      return z.NEVER
    }
  })
export const opaque = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\p{Cc}]+$/u)
const op = z.string().regex(/^[\w-]{1,160}$/)
export const revision = z.object({
  id: opaque,
  path: validPath,
  rev: opaque,
  size: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  modified: z.number().finite(),
  hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
})
export const body = z.strictObject({ file: revision })
export const change = body.extend({ operation: op })
export const query = z.strictObject({
  path: validPath,
  operation: op,
  id: opaque.optional(),
  rev: opaque.optional(),
})
export const listing = z.strictObject({
  cursor: z.string().max(8192).optional(),
  page: z.string().max(512).optional(),
})

export const move = change.extend({ path: validPath })
export const folder = z.strictObject({ path: validPath })
export const partIndex = z.coerce.number().int().min(0).max(47)
