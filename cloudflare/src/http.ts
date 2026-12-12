import { parseCookie, stringifySetCookie } from 'cookie'
import { Buffer } from 'node:buffer'
import { ZodError } from 'zod'
import type {
  ServiceRoutes,
  Handler,
  CookieOptions,
  RouteLimits,
  ServiceRequest,
  ServiceReply,
} from '../../apps/server/service.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { invalid } from '../../apps/server/protocol.ts'

export const limit = 16 * 1024 * 1024
const bad = () => new RequestError(400, 'Check the request fields and try again.')
const large = () => new RequestError(413, 'This request exceeds the connection’s size limit.')
const missing = () => new RequestError(404, 'Resource unavailable.')

export function failure(error: unknown) {
  const issue =
    error instanceof RequestError
      ? error
      : error instanceof ZodError
        ? bad()
        : new RequestError(503, 'The service is temporarily unavailable. Your local changes are safe.')
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  if (issue.retryMs > 0) headers.set('Retry-After', String(Math.ceil(issue.retryMs / 1000)))
  if (issue.status >= 500) console.error({ event: 'service_failure', status: issue.status })
  return Response.json(
    { error: issue.status, message: issue.message },
    { status: issue.status, headers },
  )
}

export async function bounded(request: Request, max: number) {
  const length = request.headers.get('Content-Length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > max)) throw large()
  const reader = request.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > max) {
        await reader.cancel()
        throw large()
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (length !== null && total !== Number(length)) throw bad()
  return Buffer.concat(chunks, total)
}

function fields(url: URL) {
  const query: Record<string, string> = Object.create(null)
  for (const [name, value] of url.searchParams) {
    if (Object.hasOwn(query, name)) throw bad()
    query[name] = value
  }
  return query
}
export function requestHead(request: Request): ServiceRequest {
  const url = new URL(request.url)
  const headers = Object.fromEntries(request.headers)
  return {
    headers,
    cookies: parseCookie(headers.cookie ?? ''),
    url: url.pathname + url.search,
    body: undefined,
    query: {},
    params: {},
  }
}

class Reply implements ServiceReply {
  headers = new Headers({ 'Cache-Control': 'no-store' })
  response?: Response
  setCookie(name: string, value: string, options: CookieOptions) {
    this.headers.append('Set-Cookie', stringifySetCookie({ name, value, ...options }))
  }
  clearCookie(name: string, options: CookieOptions) {
    this.setCookie(name, '', { ...options, maxAge: 0 })
  }
  redirect(path: string) {
    if (!/^\/\?(connected|connection_error|backupLinked)=(google|dropbox|onedrive)$/.test(path))
      throw invalid(403)
    this.headers.set('Location', '/app/' + path.slice(1))
    this.response = new Response(null, { status: 302, headers: this.headers })
  }
  header(name: string, value: string) {
    this.headers.set(name, value)
    return this
  }
  type(mime: string) {
    return this.header('Content-Type', mime)
  }
  send(data: Buffer) {
    this.response = new Response(new Uint8Array(data), { headers: this.headers })
  }
}

type Route = { method: string; segments: string[]; handler: Handler; binary?: number }
export class Router implements ServiceRoutes {
  private routes: Route[] = []
  get(path: string, handler: Handler) {
    this.routes.push({ method: 'GET', segments: path.split('/'), handler })
  }
  post(path: string, options: Handler | RouteLimits, fn?: Handler) {
    const handler = typeof options === 'function' ? options : fn
    if (!handler) throw Error('Missing handler')
    this.routes.push({ method: 'POST', segments: path.split('/'), handler })
  }
  put(path: string, options: { bodyLimit: number }, handler: Handler) {
    this.routes.push({ method: 'PUT', segments: path.split('/'), handler, binary: options.bodyLimit })
  }
  // No open FDs or timers in Workers. Durable cleanup uses the persistent alarm.
  addHook(_hook: 'onClose', _handler: () => Promise<void>) {}
  async run(request: Request, inspect?: (body: unknown) => void) {
    const req = requestHead(request)
    const url = new URL(request.url)
    const segments = url.pathname.split('/')
    const route = this.routes.find(
      (r) =>
        r.method === request.method &&
        r.segments.length === segments.length &&
        r.segments.every((s, i) => (s.startsWith(':') ? !!segments[i] : s === segments[i])),
    )
    if (!route) throw missing()
    const params: Record<string, string> = Object.create(null)
    for (const [i, s] of route.segments.entries()) {
      if (!s.startsWith(':')) continue
      try {
        params[s.slice(1)] = decodeURIComponent(segments[i])
      } catch {
        throw bad()
      }
    }
    req.params = params
    if (!url.pathname.endsWith('/callback')) req.query = fields(url)
    if (request.method !== 'GET' && request.body) {
      const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
      if (route.binary !== undefined) {
        if (type !== 'application/octet-stream') throw new RequestError(415, 'Choose a binary upload.')
        req.body = await bounded(request, Math.min(limit, route.binary))
      } else {
        if (type !== 'application/json') throw new RequestError(415, 'Use JSON for this request.')
        const raw = await bounded(request, 65536)
        try {
          req.body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
        } catch {
          throw bad()
        }
      }
    } else if (route.binary !== undefined) {
      if (request.headers.get('Content-Type') !== 'application/octet-stream') throw bad()
      req.body = Buffer.alloc(0)
    }
    inspect?.(req.body)
    const reply = new Reply()
    const result = await route.handler(req, reply)
    return reply.response ?? Response.json(result, { headers: reply.headers })
  }
}
