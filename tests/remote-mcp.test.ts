import { it, expect } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { generateKeyPair, SignJWT, exportJWK } from 'jose'
import { id } from '../packages/core/bytes.ts'
import { api } from '../apps/server/protocol.ts'
import { site } from './server-fixture.ts'

const issuer = 'https://identity.example'
const host = 'mcp.example'
const resource = 'https://' + host + '/mcp'
const keys = issuer + '/keys'

async function testIssuer() {
  const pair = await generateKeyPair('ES256')
  const pub = await exportJWK(pair.publicKey)
  const kid = id()
  const token = async (audience = resource) =>
    new SignJWT({ scope: 'vault:mcp', client_id: 'test-client' })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid })
      .setIssuer(issuer)
      .setSubject('test-user')
      .setAudience(audience)
      .setJti(id())
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(pair.privateKey)
  const calls: string[] = []
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input)
    calls.push(url)
    if (url === keys) return Response.json({ keys: [{ ...pub, kid, alg: 'ES256', use: 'sig' }] })
    if (url === issuer + '/.well-known/oauth-authorization-server')
      return Response.json({
        issuer,
        jwks_uri: keys,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        code_challenge_methods_supported: ['S256'],
      })
    throw Error('No external network access in this test')
  }
  return { token, fetch, calls }
}

it('carries SDK requests through the HTTP API, scoped grants, approval, audit, undo and revocation', async () => {
  const fixture = await testIssuer(),
    original = globalThis.fetch
  let s: Awaited<ReturnType<typeof site>> | undefined
  const client = new Client({ name: 'folio-integration', version: '1.0.0' })
  globalThis.fetch = fixture.fetch
  try {
    const current = (s = await site({ MCP_ISSUER: issuer, MCP_JWKS: keys, MCP_RESOURCE: resource }))
    const { app, auth } = current
    const root = await current.create('Knowledge'),
      other = await current.create('Personal')
    const notes = api + '/vaults/' + root + '/notes',
      ai = api + '/vaults/' + root + '/ai'
    const owner = async (url: string, payload?: Record<string, unknown>) => {
      const result = await app.inject({ method: payload ? 'POST' : 'GET', url, headers: auth, payload })
      expect(result.statusCode).toBe(200)
      return result.json()
    }
    const allowed = await owner(notes, { path: 'Work/Plan.md', text: 'Owner draft' })
    const privateNote = await owner(notes, { path: 'Workday/Personal.md', text: 'Outside folder' })
    const grant = await owner(ai + '/connections', {
      name: 'Scoped client',
      subject: 'test-user',
      client: 'test-client',
      folders: ['Work'],
      permissions: ['read', 'search', 'edit', 'archive', 'organise'],
    })
    const access = await fixture.token()
    const challenge = async (token: string) =>
      app.inject({
        method: 'POST',
        url: '/mcp',
        headers: { host, authorization: 'Bearer ' + token },
        payload: {},
      })
    expect((await challenge(await fixture.token('https://other.example/mcp'))).statusCode).toBe(401)
    const wire = new StreamableHTTPClientTransport(new URL(resource), {
      authProvider: { token: async () => access },
      fetch: async (input, init) => {
        const request = new Request(input, init)
        if (request.url !== resource) throw Error('Unexpected client destination')
        const heads = Object.fromEntries(request.headers)
        if (heads.cookie || heads.authorization !== 'Bearer ' + access)
          throw Error('Check credential separation.')
        const result = await app.inject({
          method: request.method as 'GET' | 'POST' | 'DELETE',
          url: '/mcp',
          headers: { ...heads, host },
          payload: request.method === 'POST' ? await request.text() : undefined,
        })
        const headers = new Headers()
        for (const [name, value] of Object.entries(result.headers))
          if (value !== undefined) headers.set(name, String(value))
        return new Response(result.rawPayload.length ? new Uint8Array(result.rawPayload) : null, {
          status: result.statusCode,
          headers,
        })
      },
    })
    await client.connect(wire)
    const tools = await client.listTools()
    expect(tools.tools.some((t) => t.name === 'update_note')).toBe(true)
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      client.callTool({ name, arguments: args })
    const list = await call('list_notes')
    const body = list.structuredContent as { items: { path: string }[] }
    expect(body.items.map((i) => i.path)).toEqual(['Work/Plan.md'])
    expect((await call('list_notes', { vaultId: other })).isError).toBe(true)
    expect((await call('get_note', { id: privateNote.id })).isError).toBe(true)
    const change = await call('update_note', {
      id: allowed.id,
      expectedRevision: allowed.revision,
      text: 'Assistant revision',
    })
    const ticket = change.structuredContent as { status: string; approvalId: string }
    expect(ticket.status).toBe('pending')
    expect((await owner(notes + '/' + allowed.id)).text).toBe('Owner draft')
    const before = await owner(ai)
    expect(before.requests[0].id).toBe(ticket.approvalId)
    expect(before.log).toHaveLength(0)
    const url = ai + '/requests/' + ticket.approvalId
    expect(before.requests[0].paths).toEqual(['Work/Plan.md'])
    expect(before.requests[0].payload).toBeUndefined()
    const review = await owner(url, { action: 'preview' })
    expect(review.changes).toEqual([
      { action: 'replace', path: 'Work/Plan.md', before: 'Owner draft', after: 'Assistant revision' },
    ])
    for (const [payload, status] of [
      [{ action: 'approve' }, 400],
      [{ action: 'approve', digest: '0'.repeat(64) }, 409],
    ] as const) {
      expect((await app.inject({ method: 'POST', url, headers: auth, payload })).statusCode).toBe(
        status,
      )
    }
    expect((await owner(notes + '/' + allowed.id)).text).toBe('Owner draft')
    expect((await owner(url, { action: 'approve', digest: review.digest })).status).toBe('approved')
    expect((await owner(notes + '/' + allowed.id)).text).toBe('Assistant revision')
    const after = await owner(ai)
    expect(after.requests).toHaveLength(0)
    expect(after.log).toHaveLength(1)
    expect(after.log[0].canUndo).toBe(true)
    await owner(ai + '/undo/' + after.log[0].id, { confirm: true })
    expect((await owner(ai)).log[0].canUndo).toBe(false)
    expect((await owner(notes + '/' + allowed.id)).text).toBe('Owner draft')

    const live = (await call('get_note', { id: allowed.id })).structuredContent as { revision: string }
    const removal = await call('trash_note', { id: allowed.id, expectedRevision: live.revision })
    const removalTicket = removal.structuredContent as { approvalId: string }
    const request = ai + '/requests/' + removalTicket.approvalId
    const comparison = await owner(request, { action: 'preview' })
    await owner(request, { action: 'approve', digest: comparison.digest })
    const removed = (await owner(ai)).log.find((r: { action: string }) => r.action === 'trash')
    expect(removed.canUndo).toBe(true)
    const undo = ai + '/undo/' + removed.id
    const recovered = await owner(undo, { confirm: true })
    expect(recovered.id).not.toBe(allowed.id)
    expect(
      (
        await call('move_note', {
          id: recovered.id,
          expectedRevision: recovered.rev,
          path: 'Work/Recovered.md',
        })
      ).isError,
    ).not.toBe(true)
    expect((await owner(ai)).log.find((r: { id: string }) => r.id === removed.id).canUndo).toBe(false)
    expect(
      (await app.inject({ method: 'POST', url: undo, headers: auth, payload: { confirm: true } }))
        .statusCode,
    ).toBe(409)
    expect((await call('list_deleted_notes')).structuredContent).toMatchObject({ items: [] })
    expect((await call('list_notes')).structuredContent).toMatchObject({
      items: [{ path: 'Work/Recovered.md' }],
    })
    await owner(ai + '/connections/' + grant.id, { action: 'revoke' })
    expect((await challenge(access)).statusCode).toBe(403)
    expect(fixture.calls).toEqual([issuer + '/.well-known/oauth-authorization-server', keys])
  } finally {
    globalThis.fetch = original
    try {
      await client.close()
    } finally {
      await s?.close()
    }
  }
}, 45000)
