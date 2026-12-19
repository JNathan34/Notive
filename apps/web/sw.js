// Only build-time assets are cacheable. Never cache API, OAuth, MCP or attachment responses.
const NAME = 'folio-shell-__VERSION__'
const FILES = [/*FILES*/]
const SEPARATE_HOMEPAGE = FILES.includes('/app/')
// Only the optional passphrase-protected review build needs an access cookie.
const protectedReview = false
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(NAME).then((cache) =>
      cache.addAll(
        FILES.map(
          (url) =>
            new Request(url, {
              cache: 'reload',
              credentials: protectedReview ? 'same-origin' : 'omit',
              redirect: 'error',
            }),
        ),
      ),
    ),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await Promise.all(
        (await caches.keys())
          .filter((k) => k.startsWith('folio-shell-') && k !== NAME)
          .map((k) => caches.delete(k)),
      )
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const req = event.request
  const u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== self.location.origin) return
  const entry = u.pathname === '/' || u.pathname === '/app/'
  const key = !SEPARATE_HOMEPAGE && entry ? '/index.html' : u.pathname
  if (!FILES.includes(key)) return
  event.respondWith(
    caches.open(NAME).then(async (cache) => {
      const cached = await cache.match(key)
      if (!cached) return fetch(req)
      if (protectedReview && req.mode === 'navigate') {
        // Let the review gate ask for its passphrase after expiry. An offline
        // device can still open its local copy. Keep the running app and its
        // hashed dependencies on the same version until all tabs close.
        const response = await fetch(req).catch(() => undefined)
        if (response && !response.ok) return response
        await response?.body?.cancel().catch(() => {})
      }
      return cached
    }),
  )
})
