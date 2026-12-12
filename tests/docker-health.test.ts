import { it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { promisify } from 'node:util'

it('requires a successful response directly from the local Docker readiness endpoint', async () => {
  const line = (await readFile('Dockerfile', 'utf8'))
    .split(/\r?\n/)
    .find((s) => s.startsWith('HEALTHCHECK '))
  expect(line).toContain('--timeout=6s')
  const [node, ...args]: string[] = JSON.parse(line!.slice(line!.indexOf('[')))
  expect(node).toBe('node')
  let status = 200
  const requests: string[] = []
  const server = createServer((request, reply) => {
    requests.push(request.url ?? '')
    if (request.url === '/readyz') {
      reply.statusCode = status
      if (status === 302) reply.setHeader('Location', '/livez')
    }
    reply.end(JSON.stringify({ ok: reply.statusCode === 200 }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No loopback port.')
  const probe = () =>
    promisify(execFile)(process.execPath, args, {
      env: { ...process.env, PORT: String(address.port) },
      windowsHide: true,
      timeout: 6000,
    })
  try {
    await expect(probe()).resolves.toMatchObject({ stdout: '', stderr: '' })
    status = 503
    await expect(probe()).rejects.toMatchObject({ code: 1, stdout: '', stderr: '' })
    status = 302
    await expect(probe()).rejects.toMatchObject({ code: 1, stdout: '', stderr: '' })
    expect(requests).toEqual(['/readyz', '/readyz', '/readyz'])
  } finally {
    const closed = once(server, 'close')
    server.close()
    await closed
  }
  await expect(probe()).rejects.toMatchObject({ code: 1, stdout: '', stderr: '' })
}, 30000)
