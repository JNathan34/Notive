// Bind an ephemeral TLS listener to loopback. Only the synthetic Notive origin
// is mapped here and all other DNS lookups fail in this Chromium profile.
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createServer } from 'node:https'
import { X509Certificate, createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { origin as defaultOrigin } from './runtime.mjs'

export async function loopback(dir, dispatch, origin = defaultOrigin) {
  const host = new URL(origin).hostname
  const serverKey = join(dir, 'test.key'),
    cert = join(dir, 'test.pem')
  const openssl = 'C:/Program Files/Git/usr/bin/openssl.exe'

  const result = spawnSync(
    existsSync(openssl) ? openssl : 'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=' + host,
      '-addext',
      'subjectAltName=DNS:' + host,
      '-days',
      '1',
      '-keyout',
      serverKey,
      '-out',
      cert,
    ],
    { stdio: 'ignore', windowsHide: true },
  )
  assert.equal(result.status, 0, 'OpenSSL is needed for ephemeral loopback TLS.')

  const server = createServer(
    { key: await readFile(serverKey), cert: await readFile(cert) },
    async (req, res) => {
      try {
        if (
          req.headers.host !== host ||
          !req.url.startsWith('/') ||
          req.url.startsWith('//') ||
          new URL(req.url, origin).origin !== origin ||
          !['GET', 'POST'].includes(req.method)
        )
          return res.writeHead(400).end()
        const chunks = []
        let n = 0
        for await (const chunk of req) {
          n += chunk.byteLength
          if (n > 131072) return res.writeHead(413).end()
          chunks.push(chunk)
        }
        const headers = {}
        for (const name of [
          'x-folio-client',
          'x-folio-account',
          'x-folio-link',
          'cookie',
          'content-type',
          'origin',
          'authorization',
        ])
          if (req.headers[name]) headers[name] = req.headers[name]
        const response = await dispatch(req.url, {
          method: req.method,
          headers,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
          redirect: 'manual',
        })
        const result = Object.fromEntries(response.headers)
        for (const name of [
          'content-length',
          'content-encoding',
          'transfer-encoding',
          'connection',
          'set-cookie',
        ])
          delete result[name]
        const cookies = response.headers.getSetCookie()
        if (cookies.length) result['set-cookie'] = cookies
        res.writeHead(response.status, result)
        res.end(Buffer.from(await response.arrayBuffer()))
      } catch {
        res.destroy()
      }
    },
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const pin = createHash('sha256')
    .update(new X509Certificate(await readFile(cert)).publicKey.export({ type: 'spki', format: 'der' }))
    .digest('base64')
  const args = [
    '--ignore-certificate-errors-spki-list=' + pin,
    '--no-proxy-server',
    '--host-resolver-rules=MAP ' + host + ' 127.0.0.1:' + server.address().port + ', MAP * ~NOTFOUND',
  ]

  return { server, args }
}
