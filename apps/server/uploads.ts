import { z } from 'zod'
import { id, sha, bytes } from '../../packages/core/bytes.ts'
import { pathOf } from '../../packages/security/paths.ts'
import {
  chunkBytes,
  partSize,
  threshold,
  fileLimit,
  type Upload,
} from '../../packages/providers/upload.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { Registry } from '../../packages/storage/registry.ts'
import type { RemoteFile, Cloud } from '../../packages/types/index.ts'

const opaque = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[^\p{Cc}]+$/u)
export const uploadSchema = z
  .strictObject({
    path: opaque.refine((v) => {
      try {
        return pathOf(v) === v
      } catch {
        return false
      }
    }),
    operation: z.string().regex(/^[\w-]{1,160}$/),
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    id: opaque.optional(),
    rev: opaque.optional(),
    size: z.number().int().min(threshold).max(fileLimit),
  })
  .refine((v) => !!v.id === !!v.rev)
export type Owner = { user: string; provider: Cloud | 'server'; root: string; account: string }
interface Row {
  token: string
  user: string
  provider: string
  binding: string
  signature: string
  size: number
  expires: number
}
type Part = { iv: Uint8Array; encrypted: Uint8Array }
const unavailable = () =>
  new RequestError(409, 'Transfer expired or unavailable. Retry to start a fresh upload.')
const limited = () => new RequestError(429, 'The transfer queue is full. Retry later.', 60000)
const context = (s: Row, n: number) =>
  bytes(JSON.stringify(['folio-transfer-v1', s.token, s.signature, n]))
const binding = (o: Owner) => sha(JSON.stringify([o.user, o.provider, o.root, o.account]))
const signature = (bound: string, p: Upload) =>
  sha(JSON.stringify([bound, p.path, p.operation, p.id ?? null, p.rev ?? null, p.hash, p.size]))
const hour = 60 * 60 * 1000

// Store only authenticated ciphertext for unfinished transfers. The final path
// and revision arrive again at commit and must match the original digest.
export class Uploads {
  private db: Registry
  private key: CryptoKey
  private committing = new Set<string>()
  constructor(db: Registry, key: CryptoKey) {
    this.db = db
    this.key = key
  }
  sweep() {
    this.db.run('DELETE FROM uploads WHERE expires<=?', Date.now())
  }
  private find(o: Owner, token: string, bound: string) {
    const row = this.db.one<Row>(
      'SELECT * FROM uploads WHERE token=? AND user=? AND binding=? AND expires>?',
      token,
      o.user,
      bound,
      Date.now(),
    )
    if (!row) throw unavailable()
    return row
  }
  private remove(row: Row) {
    this.db.run('DELETE FROM uploads WHERE token=? AND user=?', row.token, row.user)
  }
  async begin(o: Owner, raw: unknown, maxFileBytes = fileLimit) {
    const input = uploadSchema.parse(raw),
      bound = await binding(o),
      key = await signature(bound, input)
    if (input.size > maxFileBytes)
      throw new RequestError(
        413,
        'This connection supports files up to ' +
          maxFileBytes / 1048576 +
          ' MiB. Keep this file locally or use a different destination.',
      )
    return this.db.tx(() => {
      this.sweep()
      const existing = this.db.one<Row>(
        'SELECT * FROM uploads WHERE user=? AND signature=? AND binding=?',
        o.user,
        key,
        bound,
      )
      if (existing) {
        const parts = this.db.all<{ part: number }>(
          'SELECT part FROM upload_parts WHERE token=? ORDER BY part',
          existing.token,
        )
        return { token: existing.token, received: parts.map((r) => r.part) }
      }
      const stats = this.db.one<{ local: number; total: number }>(
        'SELECT COALESCE(SUM(CASE WHEN user=? THEN size ELSE 0 END),0) AS local, COALESCE(SUM(size),0) AS total FROM uploads',
        o.user,
      )!
      if (stats.local + input.size > 2 * fileLimit || stats.total + input.size > 1024 * 1024 * 1024)
        throw limited()
      const token = id()
      this.db.run(
        'INSERT INTO uploads VALUES (?,?,?,?,?,?,?)',
        token,
        o.user,
        o.provider,
        bound,
        key,
        input.size,
        Date.now() + hour,
      )
      return { token, received: [] as number[] }
    })
  }
  async put(o: Owner, token: string, part: number, content: Uint8Array, digest: string) {
    const bound = await binding(o),
      row = this.find(o, token, bound)
    if (
      !Number.isInteger(part) ||
      part < 0 ||
      part >= Math.ceil(row.size / chunkBytes) ||
      content.byteLength !== partSize(row.size, part) ||
      digest !== (await sha(content))
    )
      throw new RequestError(400, 'Upload fragment size or checksum mismatch.')
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: context(row, part) },
      this.key,
      new Uint8Array(content),
    )
    this.find(o, token, bound)
    // A repeated PUT is harmless. Never mutate an acknowledged fragment.
    this.db.run(
      'INSERT OR IGNORE INTO upload_parts VALUES (?,?,?,?)',
      token,
      part,
      iv,
      new Uint8Array(encrypted),
    )
    return { part }
  }
  async finish(
    o: Owner,
    token: string,
    raw: unknown,
    send: (spec: Upload, blob: Blob) => Promise<RemoteFile>,
  ) {
    const spec = uploadSchema.parse(raw),
      bound = await binding(o),
      row = this.find(o, token, bound)
    if (row.signature !== (await signature(bound, spec))) throw unavailable()
    if (this.committing.size >= 2 || this.committing.has(token)) throw limited()
    this.committing.add(token)
    try {
      const chunks: Uint8Array<ArrayBuffer>[] = []
      for (let i = 0; i < Math.ceil(row.size / chunkBytes); i++) {
        const part = this.db.one<Part>(
          'SELECT iv,encrypted FROM upload_parts WHERE token=? AND part=?',
          token,
          i,
        )
        if (!part) throw new RequestError(409, 'Incomplete upload. Retry to continue.')
        try {
          const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: new Uint8Array(part.iv), additionalData: context(row, i) },
            this.key,
            new Uint8Array(part.encrypted),
          )
          if (plain.byteLength !== partSize(row.size, i)) throw Error('Invalid size')
          chunks.push(new Uint8Array(plain))
        } catch {
          this.remove(row)
          throw new RequestError(409, 'Staged data is damaged. Retry from the local copy.')
        }
      }
      const blob = new Blob(chunks)
      if (blob.size !== spec.size || (await sha(blob)) !== spec.hash) {
        this.remove(row)
        throw new RequestError(409, 'Staged upload checksum mismatch. Retry from the local copy.')
      }
      this.find(o, token, bound)
      const file = await send(spec, blob)
      this.remove(row)
      return file
    } finally {
      this.committing.delete(token)
    }
  }
}
