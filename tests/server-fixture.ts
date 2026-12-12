import type { Transport } from '../packages/providers/http.ts'
import { expect } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../apps/server/config.ts'
import { createServer } from '../apps/server/app.ts'
import { api } from '../apps/server/auth.ts'
import { id } from '../packages/core/bytes.ts'

export const origin = 'http://localhost:4180'
export async function site(extra: NodeJS.ProcessEnv = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'folio-test-'))
  const settings = await config({
    ...extra,
    DATA_DIR: dir,
    PUBLIC_ORIGIN: origin,
    BACKUP_INTERVAL_HOURS: '0',
  })
  let app = await createServer(settings)
  const password = id() + id()
  const headers = { 'x-folio-client': '1', origin }
  const setup = await app.inject({
    method: 'POST',
    url: api + '/setup',
    headers,
    payload: { username: 'owner', password, key: settings.setup },
  })
  expect(setup.statusCode).toBe(200)
  const cookie = setup.cookies[0]
  const auth = { ...headers, cookie: cookie.name + '=' + cookie.value }
  const create = async (name: string) => {
    const response = await app.inject({
      method: 'POST',
      url: api + '/vaults',
      headers: auth,
      payload: { name },
    })
    expect(response.statusCode).toBe(200)
    return response.json<{ id: string }>().id
  }
  const restart = async () => {
    await app.close()
    app = await createServer(settings)
    return app
  }
  const close = async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  }
  return {
    app,
    settings,
    auth,
    headers,
    password,
    create,
    restart,
    close,
    user: setup.json<{ user: string }>().user,
  }
}

export function appTransport(
  current: () => Awaited<ReturnType<typeof createServer>>,
  cookie: string,
): Transport {
  return async (url, init) => {
    const u = new URL(url)
    if (u.origin !== origin) throw Error('Unexpected network destination')
    const headers = new Headers(init.headers)
    const raw = init.body
    const payload =
      raw instanceof Blob
        ? Buffer.from(await raw.arrayBuffer())
        : typeof raw === 'string'
          ? raw
          : undefined
    const result = await current().inject({
      method: (init.method ?? 'GET') as 'POST' | 'GET' | 'PUT',
      url: u.pathname + u.search,
      headers: { ...Object.fromEntries(headers), origin, cookie },
      payload,
    })
    const returned = new Headers()
    for (const k of ['content-type', 'x-content-sha256', 'retry-after'])
      if (result.headers[k] !== undefined) returned.set(k, String(result.headers[k]))
    return new Response(new Uint8Array(result.rawPayload), {
      status: result.statusCode,
      headers: returned,
    })
  }
}
