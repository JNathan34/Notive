// Only build-time assets are cacheable. Never cache API, OAuth, MCP or attachment responses.
const NAME = 'folio-shell-__VERSION__'
const FILES = [/*FILES*/]
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(NAME)
      .then((cache) =>
        cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload', credentials: 'omit' }))),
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
  const key = u.pathname === '/' || u.pathname === '/app/' ? '/index.html' : u.pathname
  if (!FILES.includes(key)) return
  event.respondWith(caches.open(NAME).then(async (cache) => (await cache.match(key)) || fetch(req)))
})
