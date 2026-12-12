import { it, expect } from 'vitest'
import { PassThrough } from 'node:stream'
import { Client, type Transport } from '@modelcontextprotocol/client'
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { mcpServer } from '../apps/mcp/tools.ts'
import { mcpBodyLimit } from '../apps/mcp/limits.ts'
import { id } from '../packages/core/bytes.ts'
import { Catalogues } from '../packages/search/catalogue.ts'
import { FileVault } from '../packages/storage/files.ts'
import { openRegistry } from '../packages/storage/node-sql.ts'
import { TestDisk } from '../packages/testing/disk.ts'
import type { Grant } from '../packages/types/index.ts'

function pipes() {
  const input = new PassThrough(),
    output = new PassThrough()
  const transport = new StdioServerTransport(input, output, { maxBufferSize: mcpBodyLimit })
  return { input, output, transport }
}

it('reads UTF-8 split across stream writes and scopes results using SDK STDIO framing', async () => {
  const db = openRegistry(':memory:'),
    vault = id()
  const service = new FileVault(vault, 'owner', db, new TestDisk())
  const grant: Grant = {
    vault,
    id: id(),
    name: 'Example',
    folders: ['Work'],
    permissions: ['read', 'search'],
    paused: false,
    expires: Date.now() + 60000,
  }
  const server = mcpServer({
    indices: new Catalogues(),
    bindings: [{ name: 'Local', service, current: () => grant }],
  })
  const { input, output, transport } = pipes()
  const client = new Client({ name: 'folio-stream', version: '1.0.0' })
  const frames = new ReadBuffer()
  let split = false
  // The SDK handles framing on both sides. The test stream replaces only the
  // child-process boundary and deliberately cuts a multi-byte character in two.
  const peer: Transport = {
    async start() {
      output.on('data', (chunk: Buffer) => {
        frames.append(chunk)
        for (let msg = frames.readMessage(); msg; msg = frames.readMessage()) peer.onmessage?.(msg)
      })
    },
    async send(message) {
      const data = Buffer.from(serializeMessage(message))
      const index = data.indexOf('雪')
      if (index === -1) input.write(data)
      else {
        split = true
        input.write(data.subarray(0, index + 1))
        await Promise.resolve()
        input.write(data.subarray(index + 1))
      }
    },
    async close() {
      input.end()
    },
  }
  try {
    const f = await service.write('Work/Conditions.md', new Blob(['雪 on the ridge']), undefined, id())
    await service.write('Personal/Diary.md', new Blob(['雪 in town']), undefined, id())
    await server.connect(transport)
    await client.connect(peer)
    const result = await client.callTool({ name: 'search_notes', arguments: { query: '雪' } })
    expect(split).toBe(true)
    const body = result.structuredContent as { items: { path: string }[] }
    expect(body.items.map((item) => item.path)).toEqual(['Work/Conditions.md'])
    const note = await client.callTool({ name: 'get_note', arguments: { id: f.id } })
    expect((note.structuredContent as { text: string }).text).toBe('雪 on the ridge')
  } finally {
    await client.close()
    await server.close()
    output.end()
    db.close()
  }
})

it('closes an oversized unfinished STDIO frame before dispatch', async () => {
  const { input, output, transport } = pipes()
  let sent = 0,
    errors = 0
  transport.onmessage = () => {
    sent++
  }
  transport.onerror = () => {
    errors++
  }
  const stopped = new Promise<void>((resolve) => {
    transport.onclose = resolve
  })
  try {
    await transport.start()
    input.write(Buffer.alloc(mcpBodyLimit, 32))
    input.write(Buffer.from('x'))
    await stopped
    expect(errors).toBe(1)
    expect(sent).toBe(0)
  } finally {
    await transport.close()
    input.end()
    output.end()
  }
})
