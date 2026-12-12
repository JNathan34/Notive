import { it, expect } from 'vitest'
import template from '../apps/web/sw.js?raw'

// Execute the exact trusted worker template with a small in-memory CacheStorage.
// A real browser installation and an offline reload are covered separately by Playwright.
async function shell(fail = false) {
  const origin = 'https://app.example'
  const files = ['/index.html', '/mark-light.png', '/assets/editor.js', '/assets/worker.js']
  const events = new Map<string, (event: unknown) => void>()
  const deleted: string[] = []
  let claimed = false
  const cache = new Map<string, Request>()
  const store = {
    open: async () => ({
      async addAll(batch: Request[]) {
        if (fail) throw Error('Interrupted install')
        for (const request of batch) cache.set(new URL(request.url).pathname, request)
      },
      async match(path: string) {
        return cache.get(path) ? new Response('cached ' + path) : undefined
      },
    }),
    keys: async () => ['folio-shell-old', 'folio-shell-fixture', 'another-product'],
    delete: async (key: string) => {
      deleted.push(key)
      return true
    },
  }
  const worker = {
    location: { origin },
    clients: {
      claim: async () => {
        claimed = true
      },
    },
    addEventListener: (event: string, handler: (event: unknown) => void) => events.set(event, handler),
  }
  class RelativeRequest extends Request {
    constructor(url: string, init?: RequestInit) {
      super(new URL(url, origin), init)
    }
  }
  const trustedSource = template
    .replace('__VERSION__', 'fixture')
    .replace('/*FILES*/', files.map((f) => JSON.stringify(f)).join(','))
  const run = new Function('self', 'caches', 'Request', 'fetch', trustedSource)
  run(worker, store, RelativeRequest, () => Promise.resolve(new Response('network')))
  const lifecycle = async (name: string) => {
    let pending: Promise<unknown> | undefined
    events.get(name)!({
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise
      },
    })
    if (!pending) throw Error('Missing event promise')
    await pending
  }
  const request = async (path: string, method = 'GET') => {
    let response: Promise<Response> | undefined
    events.get('fetch')!({
      request: new RelativeRequest(path, { method }),
      respondWith: (promise: Promise<Response>) => {
        response = promise
      },
    })
    if (!response) return
    return (await response).text()
  }
  await lifecycle('install')
  await lifecycle('activate')
  return { files, cache, deleted, claimed, request }
}

it('installs a versioned public shell, rejects partial installs and leaves other caches alone', async () => {
  const app = await shell()
  expect([...app.cache.keys()]).toEqual(app.files)
  for (const req of app.cache.values()) {
    expect(req.credentials).toBe('omit')
    expect(req.cache).toBe('reload')
  }
  expect(app.deleted).toEqual(['folio-shell-old'])
  expect(app.claimed).toBe(true)
  await expect(shell(true)).rejects.toThrow()
})
it('serves the root and bundled workers offline without intercepting account or vault traffic', async () => {
  const app = await shell()
  expect(await app.request('/')).toBe('cached /index.html')
  expect(await app.request('/app/')).toBe('cached /index.html')
  expect(await app.request('/?connected=server')).toBe('cached /index.html')
  expect(await app.request('/assets/worker.js')).toBe('cached /assets/worker.js')
  for (const path of [
    '/mcp',
    '/welcome/',
    '/pair/',
    '/api/v1/auth/device/details',
    '/.well-known/oauth-protected-resource',
    '/api/v1/auth/oidc/callback',
    '/api/v1/cloud/dropbox/callback',
    '/api/v1/vaults',
    '/Attachments/secret.pdf',
    'https://other.example/index.html',
  ]) {
    expect(await app.request(path)).toBeUndefined()
  }
  expect(await app.request('/index.html', 'POST')).toBeUndefined()
  app.cache.delete('/mark-light.png')
  expect(await app.request('/mark-light.png')).toBe('network')
})
