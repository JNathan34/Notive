import { it, expect } from 'vitest'
import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { createServer } from '../apps/server/app.ts'
import { config } from '../apps/server/config.ts'
import { api } from '../apps/server/protocol.ts'
import { nativeOrigins } from '../apps/server/device.ts'
const origin = 'https://vault.example'
async function harness() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'notive-device-')))
  const settings = await config({ DATA_DIR: dir, PUBLIC_ORIGIN: origin, BACKUP_INTERVAL_HOURS: '0' })
  let server = await createServer(settings)
  const web = { origin, 'x-folio-client': '1' }
  const post = (part: string, headers: Record<string, string>, payload: Record<string, unknown> = {}) =>
    server.inject({ method: 'POST', url: api + part, headers, payload })
  const paired = (part: string, headers: Record<string, string>, payload: Record<string, unknown>) =>
    post('/auth/device/' + part, headers, payload)
  const setup = await post('/setup', web, {
    key: settings.setup,
    username: 'owner',
    password: randomUUID(),
  })
  expect(setup.statusCode).toBe(200)
  const cookie = setup.cookies[0]
  expect(cookie.secure && cookie.httpOnly).toBe(true)
  const auth = { ...web, cookie: cookie.name + '=' + cookie.value }
  const info = (headers: Record<string, string>) =>
    server.inject({ url: api + '/auth/account', headers })
  const restart = async () => {
    await server.close()
    server = await createServer(settings)
  }
  const close = async () => {
    await server.close()
    await rm(dir, { force: true, recursive: true })
  }
  return { server, info, post, paired, web, auth, restart, close }
}
for (const native of nativeOrigins)
  it(
    'separates browser credentials, app proof and a revocable origin-bound session on ' + native,
    async () => {
      const h = await harness()
      try {
        const device = { ...h.web, origin: native }
        const started = await h.paired('start', device, { provider: 'server' })
        expect(started.statusCode).toBe(200)
        expect(started.headers['access-control-allow-credentials']).toBeUndefined()
        expect(started.headers['cache-control']).toBe('no-store')
        const { ticket, code, proof } = started.json()
        const approve = { ticket, code, provider: 'server', confirm: true }
        const details = await h.paired('details', h.auth, { ticket })
        expect(details.json().linked).toBe(true)
        expect(details.body.includes(code) || details.body.includes(proof)).toBe(false)
        expect((await h.paired('approve', h.web, approve)).statusCode).toBe(401)
        expect((await h.paired('approve', { ...h.auth, origin: native }, approve)).statusCode).toBe(403)
        expect((await h.paired('approve', h.auth, { ...approve, confirm: false })).statusCode).toBe(400)
        expect(
          (
            await h.paired('approve', h.auth, {
              ...approve,
              code: code === '12345678' ? '87654321' : '12345678',
            })
          ).statusCode,
        ).toBe(403)
        expect((await h.paired('poll', device, { ticket, proof })).json().state).toBe('pending')
        expect((await h.paired('approve', h.auth, approve)).statusCode).toBe(200)
        expect((await h.paired('poll', device, { ticket, proof: ticket })).statusCode).toBe(403)
        const redeemed = await h.paired('poll', device, { ticket, proof })
        const token = redeemed.json().token
        expect(typeof token === 'string' && token.length === 43).toBe(true)
        expect(redeemed.cookies.length).toBe(0)
        expect((await h.paired('poll', device, { ticket, proof })).statusCode).toBe(410)
        const connected = { ...device, authorization: 'Bearer ' + token }
        expect((await h.info(connected)).statusCode).toBe(200)
        expect((await h.info({ ...connected, origin: 'null' })).statusCode).toBe(403)
        expect(
          (await h.info({ ...connected, origin: [...nativeOrigins].find((s) => s !== native)! }))
            .statusCode,
        ).toBe(401)
        expect((await h.info({ ...h.web, cookie: '__Host-folio-session=' + token })).statusCode).toBe(
          401,
        )
        expect((await h.post('/auth/password', connected)).statusCode).toBe(403)
        await h.restart()
        expect((await h.info(connected)).statusCode).toBe(200)
        expect((await h.post('/auth/logout', connected)).statusCode).toBe(200)
        expect((await h.info(connected)).statusCode).toBe(401)
        expect((await h.info(h.auth)).statusCode).toBe(200)
      } finally {
        await h.close()
      }
    },
  )
it('refuses replay after sign-out, cancellation, bad guesses or restart', async () => {
  const h = await harness()
  try {
    const device = { ...h.web, origin: 'https://tauri.localhost' }
    const start = async () => (await h.paired('start', device, { provider: 'server' })).json()
    expect((await h.paired('start', h.auth, { provider: 'server' })).statusCode).toBe(403)
    expect((await h.paired('start', device, { provider: 'google' })).statusCode).toBe(503)
    const a = await start()
    expect(
      (await h.paired('poll', device, { ticket: a.ticket, proof: a.proof, cancel: true })).json().state,
    ).toBe('cancelled')
    expect((await h.paired('details', h.auth, { ticket: a.ticket })).statusCode).toBe(410)
    const b = await start()
    for (let i = 0; i < 4; i++)
      expect(
        (
          await h.paired('approve', h.auth, {
            ticket: b.ticket,
            provider: 'server',
            confirm: true,
            code: b.code === '00000000' ? '11111111' : '00000000',
          })
        ).statusCode,
      ).toBe(403)
    expect((await h.paired('details', h.auth, { ticket: b.ticket })).statusCode).toBe(410)
    const c = await start()
    await h.restart()
    expect((await h.paired('details', h.auth, { ticket: c.ticket })).statusCode).toBe(410)
    const { ticket, proof, code } = await start()
    expect(
      (await h.paired('approve', h.auth, { ticket, code, provider: 'server', confirm: true }))
        .statusCode,
    ).toBe(200)
    expect((await h.post('/auth/logout', h.auth)).statusCode).toBe(200)
    expect((await h.paired('poll', device, { ticket, proof })).statusCode).toBe(403)
  } finally {
    await h.close()
  }
})
