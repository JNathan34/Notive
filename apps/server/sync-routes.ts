import { Uploads, type Owner } from './uploads.ts'
import { chunkBytes, fileLimit } from '../../packages/providers/upload.ts'
import { z } from 'zod'
import type { ServiceRoutes, ServiceRequest } from './service.ts'
import { sha } from '../../packages/core/bytes.ts'
import type { Provider } from '../../packages/providers/index.ts'
import { RequestError } from '../../packages/providers/http.ts'
import type { SessionCore } from './session-core.ts'
import { api } from './protocol.ts'
import type { Broker } from './oauth.ts'
import type { Vaults } from './vaults.ts'

import { cloudKind, opaque, body, change, query, listing, move, folder, partIndex } from './inputs.ts'
const params = z.object({ kind: cloudKind.optional(), key: opaque })
export function syncRoutes(app: ServiceRoutes, sessions: SessionCore, vaults: Vaults, broker: Broker) {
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
  const owner = async (req: ServiceRequest): Promise<Owner> => {
    const user = await sessions.require(req)
    const { kind, key } = params.parse(req.params)
    if (!kind) {
      vaults.find(user, key)
      return { user, provider: 'server', root: key, account: user }
    }
    const account = broker.boundAccount(kind, user, req)
    return { user, provider: kind, account, root: key }
  }
  const get = async (req: ServiceRequest): Promise<Provider> => {
    const user = await sessions.require(req)
    const { kind, key } = params.parse(req.params)
    if (kind) {
      broker.boundAccount(kind, user, req)
      return broker.primary(kind, user, key)
    }
    return vaults.open(user, key)
  }
  for (const prefix of [api + '/vaults/:key', cloudPrefix]) {
    registerSync(app, prefix, transfers, owner, get)
  }
}

export const cloudPrefix = api + '/cloud/:kind/vaults/:key'
export function registerSync(
  app: ServiceRoutes,
  prefix: string,
  transfers: Uploads,
  owner: (req: ServiceRequest) => Promise<Owner>,
  get: (req: ServiceRequest) => Promise<Provider>,
  maxFileBytes = fileLimit,
) {
  const tooLarge = () =>
    new RequestError(
      413,
      'This connection supports files up to ' +
        maxFileBytes / 1048576 +
        ' MiB. Keep this file locally or use a different destination.',
    )
  const uploadPath = params.extend({ token: z.uuid() })

  app.post(prefix + '/transfers', async (req) => {
    const o = await owner(req)
    // Opening the storage provider verifies that the root is accessible and
    // not a server backup target. The same boundary is checked again at commit.
    await get(req)
    return transfers.begin(o, req.body, maxFileBytes)
  })
  app.put(prefix + '/transfers/:token/:part', { bodyLimit: chunkBytes }, async (req) => {
    const { token, part } = uploadPath.extend({ part: partIndex }).parse(req.params)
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
    if (file.size > maxFileBytes) throw tooLarge()
    const data = await (await get(req)).read(file)
    if (data.size > maxFileBytes) throw tooLarge()
    return reply
      .header('X-Content-SHA256', await sha(data))
      .type('application/octet-stream')
      .send(Buffer.from(await data.arrayBuffer()))
  })
  app.put(prefix + '/sync/write', { bodyLimit: maxFileBytes }, async (req) => {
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
    const { file, path, operation } = move.parse(req.body)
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
    const { path } = folder.parse(req.body)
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
