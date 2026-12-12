import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { id, kindOf } from '../../packages/core/bytes.ts'
import { notePath, foldersOf, segment } from '../../packages/security/paths.ts'
import { Catalogues, describe, noteText } from '../../packages/search/catalogue.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { api, type Sessions } from './auth.ts'
import type { Vaults } from './vaults.ts'
import type { Backups } from './backups.ts'

const page = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
})
const named = z.strictObject({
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
const params = z.object({ key: z.uuid(), target: z.uuid().optional() })
export const pageOf = <T>(rows: T[], q: { limit: number; offset: number }) => ({
  items: rows.slice(q.offset, q.offset + q.limit),
  nextOffset: rows.length > q.offset + q.limit ? q.offset + q.limit : null,
})
const note = z.string().max(1000000)
const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }

export function rest(app: FastifyInstance, sessions: Sessions, vaults: Vaults, backups: Backups) {
  const root = api + '/vaults',
    prefix = root + '/:key',
    catalogues = new Catalogues()
  async function open(req: FastifyRequest) {
    const { key, target } = params.parse(req.params),
      user = await sessions.require(req)
    const service = vaults.open(user, key)
    return { key, target, user, service }
  }
  async function select(req: FastifyRequest) {
    const { key, target, service } = await open(req)
    const { files } = await service.list(),
      f = files.find((f) => f.id === target && kindOf(f.path) === 'note')
    if (!f) throw new RequestError(404, 'Note unavailable.')
    return { key, f, service }
  }
  app.get(root, async (req) => {
    const user = await sessions.require(req)
    return { vaults: vaults.list(user).map(({ id, name, created }) => ({ id, name, created })) }
  })
  app.post(root, limit, async (req) => {
    const user = await sessions.require(req)
    if (!sessions.db.one('SELECT id FROM users WHERE id=? AND password IS NOT NULL', user))
      throw new RequestError(403, 'Server storage requires a local account.')
    const { name } = named.parse(req.body)
    const vault = await vaults.create(user, name)
    return { id: vault.id, name: vault.name, created: vault.created }
  })
  app.get(prefix + '/settings', async (req) => {
    const { key, user } = await open(req),
      { name } = vaults.find(user, key)
    return {
      id: key,
      name,
      format: 1,
      primary: 'server',
      backupIntervalHours: sessions.conf.interval / 3600000,
      retention: sessions.conf.retention,
    }
  })
  for (const kind of ['notes', 'attachments', 'folders'] as const) {
    app.get(prefix + '/' + kind, async (req) => {
      const q = page.parse(req.query)
      const { key, service } = await open(req),
        { files } = await service.list()
      if (kind === 'folders')
        return pageOf(
          [
            ...new Set([...(await service.folders()), ...files.flatMap((f) => foldersOf(f.path))]),
          ].sort(),
          q,
        )
      return pageOf(
        files
          .filter((f) => (kindOf(f.path) === 'note') === (kind === 'notes'))
          .sort((a, b) => a.path.localeCompare(b.path))
          .map((f) => describe(key, f)),
        q,
      )
    })
  }
  app.get(prefix + '/notes/:target', async (req) => {
    const { key, f, service } = await select(req)
    return { ...describe(key, f), text: await noteText(service, f) }
  })
  app.post(prefix + '/notes', async (req) => {
    const { key, service } = await open(req)
    const { path, text } = z.strictObject({ path: validNote, text: note }).parse(req.body)
    return describe(key, await service.write(path, new Blob([text]), undefined, id()))
  })
  app.put(prefix + '/notes/:target', async (req) => {
    const { f, service, key } = await select(req)
    const { expectedRevision, text } = z
      .strictObject({ expectedRevision: z.uuid(), text: note })
      .parse(req.body)
    if (f.rev !== expectedRevision)
      throw new RequestError(412, 'Revision changed. Fetch the note again.')
    return describe(key, await service.write(f.path, new Blob([text]), f, id()))
  })
  app.get(prefix + '/search', async (req) => {
    const q = page.extend({ q: z.string().min(1).max(512) }).parse(req.query)
    const { key, service, user } = await open(req),
      { files } = await service.list()
    return catalogues.get(key, user).query(service, files, (index) => {
      try {
        const hits = index.find(q.q, q.limit + 1, q.offset)
        return {
          items: hits.slice(0, q.limit),
          nextOffset: hits.length > q.limit ? q.offset + q.limit : null,
        }
      } catch {
        throw new RequestError(400, 'Check your search expression.')
      }
    })
  })
  app.get(prefix + '/graph', async (req) => {
    const q = page.parse(req.query)
    const { key, user, service } = await open(req),
      { files } = await service.list()
    return catalogues.get(key, user).query(service, files, (index) => {
      const notes = files.filter((f) => kindOf(f.path) === 'note')
      const slice = pageOf(notes, q)
      return {
        ...slice,
        items: slice.items.map((f) => ({
          ...describe(key, f),
          outgoing: [...(index.links.outgoing.get(f.id) ?? [])].slice(0, 500),
        })),
      }
    })
  })
  app.get(prefix + '/backups', async (req) => {
    const { user, key } = await open(req)
    const status = vaults.db.one<{ time: number; ok: number }>(
      'SELECT time,ok FROM backup_status WHERE vault=?',
      key,
    )
    return { status, ...pageOf(backups.list(user, key), page.parse(req.query)) }
  })
  app.post(prefix + '/backups', limit, async (req) => {
    const { user, key } = await open(req)
    z.strictObject({}).parse(req.body)
    return backups.create(user, key)
  })
  app.get(prefix + '/backups/:target', async (req, reply) => {
    const { user, key, target } = await open(req)
    const data = await backups.read(user, key, target!)
    return reply
      .header('Content-Disposition', 'attachment; filename="folio-backup.zip"')
      .type('application/zip')
      .send(Buffer.from(data))
  })
  app.post(prefix + '/backups/:target/restore', limit, async (req) => {
    const { user, key, target } = await open(req)
    const { name } = named.parse(req.body)
    const restored = await backups.restore(user, key, target!, name)
    return { id: restored.id, name: restored.name }
  })
  app.get(prefix + '/audit', async (req) => {
    const { key } = await open(req),
      q = page.parse(req.query)
    const rows = vaults.db.all(
      'SELECT id,actor,action,path,file,prior,rev,time FROM audits WHERE vault=? ORDER BY time DESC,id LIMIT ? OFFSET ?',
      key,
      q.limit + 1,
      q.offset,
    )
    return {
      items: rows.slice(0, q.limit),
      nextOffset: rows.length > q.limit ? q.offset + q.limit : null,
    }
  })
}
