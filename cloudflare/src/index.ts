import { parseCookie } from 'cookie'
import { RequestError } from '../../packages/providers/http.ts'
import { nativeOrigins } from '../../apps/server/device.ts'
import { cloudKind } from '../../apps/server/inputs.ts'
import { invalid } from '../../apps/server/protocol.ts'
import { failure } from './http.ts'
import { review } from './review.ts'
export { Authority } from './authority.ts'
export { Workspace } from './workspace.ts'

const callback = /^\/api\/v1\/cloud\/(?:google|dropbox|onedrive)\/callback$/
const storage = /^\/api\/v1\/cloud\/(google|dropbox|onedrive)\/vaults(?:\/|$)/
const nativeAuth = /^\/api\/v1\/auth\/(account|profile|logout|revoke-all|device\/(start|poll))$/
const security =
  "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; worker-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; frame-src 'self' blob:; connect-src 'self' https: blob:"
function protect(response: Response, request: Request, env: Env) {
  const result = new Response(response.body, response)
  const h = result.headers
  h.set('Content-Security-Policy', security)
  h.set('Strict-Transport-Security', 'max-age=15552000')
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'no-referrer')
  h.set('X-Frame-Options', 'DENY')
  h.set('Cross-Origin-Resource-Policy', 'same-origin')
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  const path = new URL(request.url).pathname
  const origin = request.headers.get('Origin')
  if (env.ACCESS_MODE === 'review') {
    // A navigation POST from a no-referrer document sends Origin: null.
    // Only the private login form needs its own origin on submission.
    if (response.status === 401 && h.get('Content-Type')?.startsWith('text/html'))
      h.set('Referrer-Policy', 'same-origin')
    h.set('X-Robots-Tag', 'noindex, nofollow')
    h.set('Cache-Control', 'private, no-store')
  }
  if (path.startsWith('/api/')) {
    h.set('Cache-Control', 'no-store')
    h.set('Vary', 'Origin')
    if (!callback.test(path) && origin && nativeOrigins.has(origin)) {
      h.set('Access-Control-Allow-Origin', origin)
      h.set('Access-Control-Expose-Headers', 'X-Content-SHA256, Retry-After')
      h.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
      h.set(
        'Access-Control-Allow-Headers',
        'Content-Type, X-Folio-Client, X-Content-SHA256, X-Folio-Account, X-Folio-Link, Authorization',
      )
      h.set('Access-Control-Max-Age', '600')
    }
  }
  return result
}
async function serve(request: Request, url: URL, env: Env) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
  const path = url.pathname
  if (path === '/' && !url.search) return Response.redirect(env.PUBLIC_ORIGIN + '/welcome/', 302)
  if (path === '/app' || path === '/welcome')
    return Response.redirect(env.PUBLIC_ORIGIN + path + '/', 302)
  let target = path
  if (path === '/' || path === '/app/' || path === '/pair/') target = '/index.html'
  else if (path.startsWith('/welcome/') && path.endsWith('/')) target += 'index.html'
  if (!/^\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(target))
    return new Response(null, { status: 404 })
  const r = await env.ASSETS.fetch(new Request(env.PUBLIC_ORIGIN + target, { method: request.method }))
  const result = new Response(r.body, r)
  result.headers.set(
    'Cache-Control',
    path === '/pair/' || path === '/'
      ? 'no-store'
      : path.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
  )
  return result
}

async function api(request: Request, url: URL, env: Env) {
  const path = url.pathname
  const method = request.method
  const origin = request.headers.get('Origin') ?? ''
  const native = nativeOrigins.has(origin)
  if (method !== 'GET' || !callback.test(path)) {
    if (origin && origin !== env.PUBLIC_ORIGIN && !native) throw invalid(403)
    if (method === 'OPTIONS') {
      if (!origin) throw invalid(403)
      return new Response(null, { status: 204 })
    }
    if (!['GET', 'POST', 'PUT'].includes(method) || request.headers.get('X-Folio-Client') !== '1')
      throw invalid(403)
    if (native) {
      if (
        parseCookie(request.headers.get('Cookie') ?? '')['__Host-folio-session'] ||
        (path.startsWith('/api/v1/auth/') && !nativeAuth.test(path))
      )
        throw invalid(403)
    } else if (request.headers.has('Authorization')) throw invalid(403)
  }
  const auth = env.AUTHORITY.getByName(env.PUBLIC_ORIGIN)
  const match = storage.exec(path)
  const headers = new Headers()
  for (const name of ['Origin', 'Authorization', 'Cookie', 'X-Folio-Account', 'X-Folio-Link']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  if (match) {
    const proof = new Request(env.PUBLIC_ORIGIN + '/', { headers })
    const grant = await auth.grant(proof, cloudKind.parse(match[1]))
    if (grant instanceof Response) return grant
    const data = new Headers()
    for (const key of ['Content-Type', 'Content-Length', 'X-Content-SHA256']) {
      const value = request.headers.get(key)
      if (value !== null) data.set(key, value)
    }
    return env.WORKSPACE.getByName(grant.channel).handle(new Request(request, { headers: data }), grant)
  }
  for (const key of ['Content-Type', 'Content-Length']) {
    const value = request.headers.get(key)
    if (value !== null) headers.set(key, value)
  }
  return auth.handle(new Request(request, { headers }))
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url)
  if (url.origin !== env.PUBLIC_ORIGIN || url.protocol !== 'https:' || url.username || url.password)
    throw invalid(403)
  if (url.pathname === '/livez' && request.method === 'GET')
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  const dynamic = url.pathname.startsWith('/api/')
  if (
    Reflect.get(env, 'SERVICE_PAUSED') === 'true' &&
    (dynamic || request.method === 'POST' || url.pathname === '/readyz' || url.pathname === '/pair/')
  )
    throw new RequestError(503, 'Accounts are temporarily paused. Local vaults are still available.')
  if (dynamic || request.method === 'POST' || url.pathname === '/readyz') {
    const strict =
      request.method === 'POST' &&
      (!dynamic || /\/(authorize|approve|start|finish|delete|remove|recovery)$/.test(url.pathname))
    const limiter = strict ? env.AUTH_RATE : env.API_RATE
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
    const result = await limiter.limit({
      key: (strict ? url.pathname.split('/').at(-1) + ':' : '') + ip,
    })
    if (!result.success)
      throw new RequestError(429, 'Too many requests. Wait before trying again.', 60000)
  }
  const blocked = await review(request, env)
  if (blocked) return blocked
  if (url.pathname === '/readyz' && request.method === 'GET') {
    const ok = await env.AUTHORITY.getByName(env.PUBLIC_ORIGIN).healthy()
    return Response.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
  }
  if (dynamic) return api(request, url, env)
  return serve(request, url, env)
}

export default {
  async fetch(request, env) {
    try {
      return protect(await route(request, env), request, env)
    } catch (error) {
      return protect(failure(error), request, env)
    }
  },
} satisfies ExportedHandler<Env>
