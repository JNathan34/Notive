// Test-only preload for the disposable Node child in check-replicas. Observe the
// lengths that arrived at the loopback service without reading the request body
// or changing the response. Never send URLs, transfer handles, cookies or account IDs.
import { subscribe } from 'node:diagnostics_channel'
if (typeof process.send === 'function') {
  subscribe('http.server.response.finish', ({ request, response }) => {
    if (
      request.socket?.remoteAddress !== '127.0.0.1' ||
      !process.connected ||
      request.method !== 'PUT' ||
      response.statusCode !== 200
    )
      return
    const part = request.url.match(/\/transfers\/[^/?]+\/(\d+)$/)
    if (!part) return
    process.send({ part: Number(part[1]), bytes: Number(request.headers['content-length']) })
  })
}
