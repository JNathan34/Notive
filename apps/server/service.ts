// Common contract used by Fastify and the Workers HTTP adapter.
// Each route still owns validation of parameters, query and body.
export interface ServiceRequest {
  headers: Record<string, string | string[] | undefined> & {
    origin?: string
    authorization?: string
  }
  cookies: Record<string, string | undefined>
  url: string
  body: unknown
  query: unknown
  params: unknown
}
export interface CookieOptions {
  httpOnly: true
  path: string
  secure: boolean
  sameSite: 'lax' | 'none'
  maxAge?: number
}
export interface ServiceReply {
  setCookie(name: string, value: string, options: CookieOptions): unknown
  clearCookie(name: string, options: CookieOptions): unknown
  redirect(path: string): unknown
  header(name: string, value: string): ServiceReply
  type(name: string): ServiceReply
  send(data: Buffer): unknown
}
export type Handler = (req: ServiceRequest, reply: ServiceReply) => Promise<unknown>
export interface RouteLimits {
  config: { rateLimit: { max: number; timeWindow: string } }
}
export interface ServiceRoutes {
  get(path: string, handler: Handler): unknown
  post(path: string, handler: Handler): unknown
  post(path: string, options: RouteLimits, handler: Handler): unknown
  put(path: string, options: { bodyLimit: number }, handler: Handler): unknown
  addHook(hook: 'onClose', handler: () => Promise<void>): unknown
}
