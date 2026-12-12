import { createHmac, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { parseCookie, stringifySetCookie } from 'cookie'
import { nativeOrigins } from '../../apps/server/device.ts'
import { invalid } from '../../apps/server/protocol.ts'
import { bounded } from './http.ts'
import { RequestError } from '../../packages/providers/http.ts'

const cookie = '__Host-notive-review'
const timeout = 12 * 60 * 60
const form =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Private review · Notive</title><style>body{margin:0;background:#f8f8ff;color:#241b44;font:1rem/1.6 system-ui}main{max-width:24rem;margin:12vh auto;padding:2rem}h1{font:2.6rem Georgia,serif}button,input{display:block;box-sizing:border-box;width:100%;border:1px solid #817798;padding:.8rem 1rem;font:inherit;border-radius:.75rem;margin:.5rem 0 1rem}button{background:#5b2ee2;color:white;font-weight:600;cursor:pointer}input:focus,button:focus{outline:3px solid #241b44;outline-offset:3px}</style></head><body><main><strong>Notive</strong><h1>Private review</h1><form method="post"><label>Review passphrase<input type="password" name="access" required maxlength="128" autocomplete="current-password"></label><button>Open Notive</button></form></main></body></html>'
const same = (a: string, b: string) => {
  const left = Buffer.from(a),
    right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export async function review(request: Request, env: Env) {
  const mode: string = env.ACCESS_MODE
  if (mode === 'public') return
  if (mode !== 'review') throw invalid(403)
  const key: unknown = Reflect.get(env, 'REVIEW_KEY')
  if (typeof key !== 'string' || key.length < 32 || key.length > 128)
    return new Response(null, { status: 503 })
  const url = new URL(request.url)
  const now = Math.floor(Date.now() / 1000)
  const sign = (deadline: string) =>
    createHmac('sha256', key)
      .update(JSON.stringify(['review', env.PUBLIC_ORIGIN, deadline]))
      .digest('base64url')
  const raw = parseCookie(request.headers.get('Cookie') ?? '')[cookie] ?? ''
  const match = /^([0-9]{10})\.([a-zA-Z0-9_-]{43})$/.exec(raw)
  if (
    match &&
    Number(match[1]) > now &&
    Number(match[1]) <= now + timeout &&
    same(match[2], sign(match[1]))
  )
    return
  const isApi = url.pathname.startsWith('/api/')
  if (isApi) {
    // A new app can only obtain a code. It still requires approval in a
    // review-authorised browser. No review credential is embedded in an app.
    if (
      nativeOrigins.has(request.headers.get('Origin') ?? '') &&
      (request.method === 'OPTIONS' ||
        /^\/api\/v1\/(setup|auth\/device\/(start|poll))$/.test(url.pathname) ||
        /^Bearer [a-zA-Z0-9_-]{43}$/.test(request.headers.get('Authorization') ?? ''))
    )
      return
    throw new RequestError(403, 'Open the private review in your browser to continue.')
  }
  const entries = ['/', '/app/', '/welcome/', '/pair/']
  if (!entries.includes(url.pathname) || url.search) throw invalid(403)
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow',
  })
  if (request.method === 'POST') {
    if (
      request.headers.get('Origin') !== env.PUBLIC_ORIGIN ||
      request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded'
    )
      throw invalid(403)
    const fields = new URLSearchParams((await bounded(request, 1024)).toString())
    if (fields.getAll('access').length !== 1 || !same(fields.get('access') ?? '', key))
      throw invalid(403)
    const expires = String(now + timeout)
    headers.set(
      'Set-Cookie',
      stringifySetCookie({
        name: cookie,
        value: expires + '.' + sign(expires),
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        maxAge: timeout,
      }),
    )
    headers.set('Location', url.pathname)
    return new Response(null, { status: 303, headers })
  }
  return new Response(form, { status: 401, headers })
}
