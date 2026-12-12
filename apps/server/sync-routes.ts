import { Uploads, type Owner } from './uploads.ts'
import { chunkBytes } from '../../packages/providers/upload.ts'
import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { sha } from '../../packages/core/bytes.ts'
import { pathOf } from '../../packages/security/paths.ts'
import type { Provider } from '../../packages/providers/index.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { api, type Sessions } from './auth.ts'
import { cloudKind, type Broker } from './oauth.ts'
import type { Vaults } from './vaults.ts'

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
const opaque = z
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
const body = z.strictObject({ file: revision })
const change = body.extend({ operation: op })
const query = z.strictObject({
  path: validPath,
  operation: op,
  id: opaque.optional(),
  rev: opaque.optional(),
})
const listing = z.strictObject({
  cursor: z.string().max(8192).optional(),
  page: z.string().max(512).optional(),
})
const params = z.object({ kind: cloudKind.optional(), key: opaque })
export function syncRoutes(app: FastifyInstance, sessions: Sessions, vaults: Vaults, broker: Broker) {
  const transfers = new Uploads(sessions.db, sessions.conf.key)
  transfers.sweep()
  const cleanup = setInterval(() => {
    try {
      transfers.sweep()
    } catch {
      console.error('Temporary upload cleanup failed. Check server storage.')
    }
  }, 300000)
  cleanup.unref()
  app.addHook('onClose', async () => {
    clearInterval(cleanup)
  })
  const uploadPath = params.extend({ token: z.uuid() })
  const owner = async (req: FastifyRequest): Promise<Owner> => {
    const user = await sessions.require(req)
    const { kind, key } = params.parse(req.params)
    if (!kind) {
      vaults.find(user, key)
      return { user, provider: 'server', root: key, account: user }
    }
    const linked = sessions.db.one<{ account: string }>(
      'SELECT account FROM cloud WHERE user=? AND provider=?',
      user,
      kind,
    )
    if (!linked) throw new RequestError(401, 'Connect the original storage account.')
    return { user, provider: kind, account: linked.account, root: key }
  }
  const get = async (req: FastifyRequest): Promise<Provider> => {
    const user = await sessions.require(req)
    const { kind, key } = params.parse(req.params)
    if (kind) return broker.primary(kind, user, key)
    return vaults.open(user, key)
  }
  for (const prefix of [api + '/vaults/:key', api + '/cloud/:kind/vaults/:key']) {
    app.post(prefix + '/transfers', async (req) => {
      const o = await owner(req)
      // Opening the storage provider verifies that the root is accessible and
      // not a server backup target. The same boundary is checked again at commit.
      await get(req)
      return transfers.begin(o, req.body)
    })
    app.put(prefix + '/transfers/:token/:part', { bodyLimit: chunkBytes }, async (req) => {
      const { token, part } = uploadPath
        .extend({ part: z.coerce.number().int().min(0).max(47) })
        .parse(req.params)
      const digest = req.headers['x-content-sha256']
      if (!Buffer.isBuffer(req.body) || typeof digest !== 'string')
        throw new RequestError(400, 'Missing upload data or checksum.')
      return transfers.put(await owner(req), token, part, req.body, digest)
    })
    app.post(prefix + '/transfers/:token/finish', async (req) => {
      const { token } = uploadPath.parse(req.params)
      const identity = await owner(req)
      return transfers.finish(identity, token, req.body, async (spec, blob) => {
        const current = await owner(req)
        if (current.account !== identity.account || current.user !== identity.user)
          throw new RequestError(403, 'Storage account changed during upload.')
        const { id, rev, path, operation } = spec
        const expected = id && rev ? { path, id, rev, modified: 0, size: 0 } : undefined
        const provider = await get(req)
        return provider.write(path, blob, expected, operation)
      })
    })
    app.get(prefix + '/health', async (req) => (await get(req)).health())
    app.post(prefix + '/sync/list', async (req) => {
      const { cursor, page } = listing.parse(req.body)
      if (page) throw new RequestError(400, 'Unknown page key.')
      const result = await (await get(req)).list(cursor)
      if (result.files.length > 60000) throw new RequestError(413, 'Split this vault before syncing.')
      return result
    })
    app.post(prefix + '/sync/read', async (req, reply) => {
      const { file } = body.parse(req.body)
      const data = await (await get(req)).read(file)
      if (data.size > 96 * 1024 * 1024) throw new RequestError(413, 'File is too large.')
      return reply
        .header('X-Content-SHA256', await sha(data))
        .type('application/octet-stream')
        .send(Buffer.from(await data.arrayBuffer()))
    })
    app.put(prefix + '/sync/write', { bodyLimit: 96 * 1024 * 1024 }, async (req) => {
      const { path, id, rev, operation } = query.parse(req.query)
      if (
        !Buffer.isBuffer(req.body) ||
        !req.headers['x-content-sha256'] ||
        (await sha(req.body)) !== req.headers['x-content-sha256']
      )
        throw new RequestError(400, 'Upload checksum mismatch.')
      if (!!rev !== !!id) throw new RequestError(400, 'Both the file ID and its revision are required.')
      const expected = id && rev ? { path, id, rev, modified: 0, size: 0 } : undefined
      return (await get(req)).write(path, new Blob([new Uint8Array(req.body)]), expected, operation)
    })
    app.post(prefix + '/sync/move', async (req) => {
      const { file, path, operation } = change.extend({ path: validPath }).parse(req.body)
      return (await get(req)).move(file, path, operation)
    })
    app.post(prefix + '/sync/trash', async (req) => {
      const { file, operation } = change.parse(req.body)
      const p = await get(req)
      if (!p.capabilities.recoverable)
        throw new RequestError(405, 'Provider has no safe trash operation.')
      await p.trash(file, operation)
      return { ok: true }
    })
    app.post(prefix + '/folders', async (req) => {
      const { path } = z.strictObject({ path: validPath }).parse(req.body)
      const p = await get(req)
      if (!p.folder) throw new RequestError(405, 'This provider cannot create empty folders.')
      await p.folder(path)
      return { ok: true }
    })
    app.post(prefix + '/history', async (req) => {
      const { file } = body.parse(req.body)
      const p = await get(req)
      if (!p.history) throw new RequestError(405, 'Use the device’s recovery history.')
      return p.history(file)
    })
  }
}
