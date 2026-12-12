import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { mcpBodyLimit } from '../mcp/limits.ts'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { verifier, mcpScope, protectedResource } from '../../packages/security/access-token.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { pending } from '../mcp/access.ts'
import { approve, reject, undo, previewProposal, proposalSummary, type Audit } from '../mcp/review.ts'
import { GrantBook } from '../mcp/grants.ts'
import { mcpServer } from '../mcp/tools.ts'
import { api, type Sessions, invalid } from './auth.ts'
import type { Vaults } from './vaults.ts'

import { decision, state, confirmation } from './inputs.ts'
const params = z.object({ key: z.uuid(), target: z.uuid().optional() })
export function aiRoutes(app: FastifyInstance, sessions: Sessions, vaults: Vaults) {
  const { conf, db } = sessions,
    config = conf.mcp
  const book = new GrantBook(db)
  const base = api + '/vaults/:key/ai'
  async function owner(req: FastifyRequest) {
    const { key, target } = params.parse(req.params),
      user = await sessions.require(req)
    const service = vaults.open(user, key)
    return { key, user, service, target: target! }
  }
  app.get(base, async (req) => {
    const { key, user } = await owner(req)
    db.run(
      "UPDATE approvals SET status='expired',payload='{}' WHERE vault=? AND time<? AND status='pending'",
      key,
      Date.now() - 86400000,
    )
    const requests = pending(db, key).map((r) => proposalSummary(db, r))
    const log = db.all<Audit>(
      "SELECT * FROM audits WHERE vault=? AND actor LIKE 'ai:%' ORDER BY time DESC LIMIT 50",
      key,
    )
    return {
      endpoint: config?.resource,
      issuer: config?.issuer,
      connections: book.list(user, key),
      requests,
      log: log.map((row) => ({
        ...row,
        canUndo:
          row.action !== 'folder' &&
          !!row.file &&
          !!db.one(
            'SELECT id FROM files WHERE vault=? AND id=? AND rev=? AND path=? AND (COALESCE(deleted,0)>0)=?',
            key,
            row.file,
            row.rev,
            row.path,
            row.action === 'trash' ? 1 : 0,
          ),
      })),
    }
  })
  app.post(base + '/connections', async (req) => {
    const { key, user } = await owner(req)
    if (!config) throw new RequestError(409, 'Configure remote MCP first.')
    return book.add(user, key, config.issuer, req.body)
  })
  app.post(base + '/connections/:target', async (req) => {
    const { key, user, target } = await owner(req)
    return book.change(user, key, target, state.parse(req.body).action)
  })
  app.post(base + '/requests/:target', async (req) => {
    const { key, user, service, target } = await owner(req)
    const request = decision.parse(req.body)
    if (request.action === 'reject') return reject(db, key, target)
    const session = book.review(user, service, conf.origin)
    const row = db.one<{ grant_id: string }>(
      'SELECT grant_id FROM approvals WHERE id=? AND vault=?',
      target,
      key,
    )
    session.bindings = session.bindings.filter((b) => b.current()?.id === row?.grant_id)
    if (
      !config ||
      !book.list(user, key).some((g) => g.id === row?.grant_id && g.issuer === config.issuer)
    )
      throw invalid(403)
    return request.action === 'approve'
      ? approve(session, db, key, target, request.digest)
      : previewProposal(session, db, key, target)
  })
  app.post(base + '/undo/:target', async (req) => {
    const { service, target } = await owner(req)
    confirmation.parse(req.body)
    return undo(service, target)
  })
  if (!config) return
  const verify = verifier(config),
    endpoint = new URL(config.resource),
    metadata = '/.well-known/oauth-protected-resource/mcp'
  const guard = (req: FastifyRequest) => {
    if (
      req.host.toLowerCase() !== endpoint.host ||
      (req.headers.origin && !conf.allowed.includes(req.headers.origin))
    )
      throw invalid(403)
  }
  const discover = async (req: FastifyRequest, reply: FastifyReply) => {
    guard(req)
    reply.header('Vary', 'Origin')
    if (req.headers.origin) reply.header('Access-Control-Allow-Origin', req.headers.origin)
    return protectedResource(config)
  }
  app.get(metadata, discover)
  app.get('/.well-known/oauth-protected-resource', discover)
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: mcpBodyLimit,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    handler: async (req, reply) => {
      guard(req)
      reply.header('Cache-Control', 'no-store')
      const authorization = req.headers.authorization
      const token = authorization && /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(authorization)?.[1]
      const user = token ? await verify(token).catch(() => undefined) : undefined
      if (!user) {
        return reply
          .code(401)
          .header(
            'WWW-Authenticate',
            'Bearer resource_metadata="' + endpoint.origin + metadata + '", scope="' + mcpScope + '"',
          )
          .send({ error: 'invalid_token' })
      }
      const session = book.connect(user, conf.origin, (owner, key) => vaults.open(owner, key))
      const handler = createMcpHandler(() => mcpServer(session), {
        legacy: 'stateless',
        responseMode: 'json',
        maxSubscriptions: 0,
        logger: {},
      })
      try {
        const headers = new Headers()
        for (const [name, value] of Object.entries(req.headers)) {
          if (
            typeof value === 'string' &&
            (['accept', 'content-type', 'last-event-id'].includes(name) || name.startsWith('mcp-'))
          )
            headers.set(name, value)
        }
        const request = new Request(config.resource, {
          method: req.method,
          headers,
          body: req.method === 'POST' ? JSON.stringify(req.body) : undefined,
        })
        const result = await handler.fetch(request)
        for (const [name, value] of result.headers) {
          if (['content-type', 'allow', 'retry-after'].includes(name) || name.startsWith('mcp-'))
            reply.header(name, value)
        }
        reply.code(result.status)
        if (!result.body) return reply.send()
        return reply.send(Buffer.from(await result.arrayBuffer()))
      } finally {
        await handler.close()
      }
    },
  })
}
