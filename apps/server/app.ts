import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { access, lstat, realpath } from 'node:fs/promises'
import { existsSync, constants } from 'node:fs'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import staticFiles from '@fastify/static'
import { ZodError } from 'zod'
import { openRegistry } from '../../packages/storage/node-sql.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { api, invalid, Sessions } from './auth.ts'
import { oidcRoutes } from './oidc.ts'
import { deviceRoutes, nativeOrigins } from './device.ts'
import { verifyPassword } from './auth.ts'
import { Broker } from './oauth.ts'
import { Vaults } from './vaults.ts'
import { CloudBackup } from './cloud-backup.ts'
import { Backups } from './backups.ts'
import { syncRoutes } from './sync-routes.ts'
import { aiRoutes } from './ai.ts'
import { rest } from './rest.ts'
import type { Config } from './config.ts'

const version = '0.1.0'
const publicRoutes = new Set([
  api + '/setup',
  api + '/auth/login',
  api + '/auth/oidc/authorize',
  api + '/auth/device/start',
  api + '/auth/device/details',
  api + '/auth/device/poll',
])
const storageCallback = /^\/api\/v1\/cloud\/(?:google|dropbox|onedrive)\/callback$/
const nativeActions = new Set(['account', 'logout', 'revoke-all', 'device/start', 'device/poll'])
const storageStart = /^\/api\/v1\/cloud\/(?:google|dropbox|onedrive)\/authorize$/
export async function createServer(
  config: Config,
  observeRoute?: (method: string, path: string) => void,
  onFailure?: (kind: 'request' | 'readiness', status: number) => void,
) {
  const app = Fastify({
    logger: false,
    trustProxy: config.proxies.length ? config.proxies : false,
    bodyLimit: 4 * 1024 * 1024,
    requestTimeout: 150000,
    connectionTimeout: 165000,
    routerOptions: { maxParamLength: 1024 },
  })
  if (observeRoute)
    app.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method]
      for (const method of methods)
        if (route.url.startsWith(api + '/') && method !== 'HEAD' && method !== 'OPTIONS')
          observeRoute(method, route.url)
    })
  const path = join(config.state, 'folio.sqlite')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = path + suffix
    const info = await lstat(file).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (info && (!info.isFile() || info.nlink !== 1 || (await realpath(file)) !== file))
      throw Error('Unsafe database path.')
  }
  const db = openRegistry(path)
  const sessions = new Sessions(db, config),
    broker = new Broker(sessions),
    vaults = new Vaults(db, config),
    backups = new Backups(vaults)
  const cloudBackup = new CloudBackup(sessions, broker, backups)
  backups.onSnapshot = (user, entry) => cloudBackup.onSnapshot(user, entry)
  let stop: ReturnType<Backups['start']> | undefined
  app.addHook('onClose', async () => {
    try {
      await stop?.()
    } finally {
      db.close()
    }
  })
  try {
    await broker.checkKey()
    stop = backups.start()
    await app.register(cookie)
    await app.register(helmet, {
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          frameSrc: ["'self'", 'blob:'],
          workerSrc: ["'self'", 'blob:'],
          imgSrc: ["'self'", 'blob:', 'data:'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          connectSrc: ["'self'", 'https:', 'blob:', ...config.allowed],
          mediaSrc: ["'self'", 'blob:'],
          fontSrc: ["'self'", 'data:'],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
      strictTransportSecurity: config.secure ? { maxAge: 15552000 } : false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    })
    await app.register(rateLimit, { max: 900, timeWindow: '1 minute', skipOnError: false })
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) =>
      done(null, body),
    )
    app.setErrorHandler((error, _req, reply) => {
      const err = error as { statusCode?: number; code?: string }
      const known = error instanceof RequestError
      const status = known
        ? error.status
        : error instanceof ZodError
          ? 400
          : err.code === 'ENOSPC'
            ? 507
            : err.statusCode && err.statusCode >= 400 && err.statusCode < 500
              ? err.statusCode
              : 500
      if (status >= 500) onFailure?.('request', status)
      const messages: Record<number, string> = {
        400: 'Check the request fields and try again.',
        401: 'Sign in to continue.',
        403: 'Permission denied.',
        404: 'Resource unavailable.',
        409: 'The file changed. Refresh and retry.',
        413: 'This request exceeds the size limit.',
        415: 'Unsupported content type.',
        429: 'Too many requests. Wait before trying again.',
        507: 'Storage is full. Free space and retry.',
      }
      if (known && error.retryMs > 0)
        reply.header('Retry-After', String(Math.ceil(error.retryMs / 1000)))
      const message = known
        ? error.message
        : (messages[status] ??
          'Operation could not finish. Check the server volumes, access and recovery state.')
      return reply.code(status).header('Cache-Control', 'no-store').send({ error: status, message })
    })
    app.addHook('onRequest', async (req, reply) => {
      const path = req.routeOptions.url?.startsWith('/api/')
        ? req.routeOptions.url
        : req.url.split('?')[0]
      if (
        config.mcp &&
        new URL(config.mcp.resource).host !== new URL(config.origin).host &&
        req.host === new URL(config.mcp.resource).host &&
        path !== '/mcp' &&
        !path.startsWith('/.well-known/oauth-protected-resource')
      )
        throw invalid(403)
      if (!path.startsWith('/api/')) return
      reply.header('Cache-Control', 'no-store').header('Vary', 'Origin')
      if (
        req.method === 'GET' &&
        (path === api + '/auth/oidc/callback' ||
          path === api + '/cloud/:kind/callback' ||
          storageCallback.test(path))
      )
        return
      const origin = req.headers.origin
      const native = !!origin && config.secure && nativeOrigins.has(origin)
      if (origin && !native && !config.allowed.includes(origin)) throw invalid(403)
      if (native && req.cookies[sessions.cookie]) throw invalid(403)
      if (origin) {
        reply
          .header('Access-Control-Allow-Origin', origin)
          .header('Access-Control-Expose-Headers', 'X-Content-SHA256, Retry-After')
        if (!native) reply.header('Access-Control-Allow-Credentials', 'true')
      }
      if (req.method === 'OPTIONS') {
        if (!origin) throw invalid(403)
        return reply
          .header('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
          .header(
            'Access-Control-Allow-Headers',
            'Content-Type, X-Folio-Client, X-Content-SHA256, X-Folio-Account, X-Folio-Link' +
              (native ? ', Authorization' : ''),
          )
          .header('Access-Control-Max-Age', '600')
          .code(204)
          .send()
      }
      if (req.headers['x-folio-client'] !== '1') throw invalid(403)
      if (
        native &&
        ((path === api + '/setup' && req.method !== 'GET') ||
          (path.startsWith(api + '/auth/') && !nativeActions.has(path.slice((api + '/auth/').length))))
      )
        throw invalid(403)
      if ((path === api + '/cloud/:kind/authorize' || storageStart.test(path)) && sessions.needsSetup())
        throw new RequestError(403, 'The site owner must finish setup before enabling cloud storage.')
      if (
        !publicRoutes.has(path) &&
        path !== api + '/cloud/:kind/authorize' &&
        !storageStart.test(path)
      )
        await sessions.require(req)
    })
    app.options(api + '/*', async (_req, reply) => reply.code(204).send())
    app.get('/livez', async () => ({ ok: true }))
    app.get('/readyz', async (_req, reply) => {
      try {
        db.one('SELECT 1')
        await Promise.all(
          [config.root, config.state, config.config, config.backups].map(async (dir) => {
            if (!(await lstat(dir)).isDirectory() || (await realpath(dir)) !== dir)
              throw Error('Unavailable volume.')
            await access(dir, constants.R_OK | constants.W_OK | constants.X_OK)
          }),
        )
        return { ok: true }
      } catch {
        onFailure?.('readiness', 503)
        return reply.code(503).send({ ok: false })
      }
    })
    app.get('/version', async () => ({ version }))
    app.get(api + '/status', async (req) => {
      const user = await sessions.require(req)
      const failures = db.one<{ count: number }>(
        'SELECT count(*) AS count FROM backup_status b JOIN vaults v ON v.id=b.vault WHERE v.owner=? AND b.ok=0',
        user,
      )
      return {
        version,
        uptime: Math.floor(process.uptime()),
        rss: process.memoryUsage().rss,
        backupFailures: failures?.count ?? 0,
        availableProviders: Object.keys(config.providers),
        mcp: config.mcp?.resource ?? null,
      }
    })
    sessions.register(app)
    deviceRoutes(app, sessions)
    oidcRoutes(app, sessions, verifyPassword)
    broker.register(app)
    cloudBackup.register(app)
    syncRoutes(app, sessions, vaults, broker)
    rest(app, sessions, vaults, backups)
    aiRoutes(app, sessions, vaults)
    const siteRoot = fileURLToPath(new URL('../site/dist/', import.meta.url))
    if (existsSync(join(siteRoot, 'index.html'))) {
      await app.register(staticFiles, {
        root: siteRoot,
        prefix: '/welcome/',
        index: 'index.html',
        dotfiles: 'deny',
        decorateReply: false,
        setHeaders: (res, file) => {
          res.header('Cache-Control', 'no-cache')
          if (file.endsWith('Field-atlas.zip'))
            res.header('Content-Disposition', 'attachment; filename="Field-atlas.zip"')
        },
      })
      app.get('/welcome', async (_req, reply) => reply.redirect('/welcome/'))
    }
    const root = fileURLToPath(new URL('../web/dist/', import.meta.url))
    if (existsSync(join(root, 'index.html'))) {
      await app.register(staticFiles, {
        root,
        index: 'index.html',
        dotfiles: 'deny',
        setHeaders: (res, file) => {
          if (file.endsWith('sw.js') || file.endsWith('index.html'))
            res.header('Cache-Control', 'no-cache')
        },
      })
      app.get('/pair/', async (_req, reply) =>
        reply.header('Cache-Control', 'no-store').sendFile('index.html'),
      )
      app.get('/app/', async (_req, reply) =>
        reply.header('Cache-Control', 'no-cache').sendFile('index.html'),
      )
    }
    await app.ready()
    return app
  } catch (error) {
    await app.close()
    throw error
  }
}
