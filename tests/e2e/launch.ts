import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../../apps/server/config.ts'
import { createServer } from '../../apps/server/app.ts'

if (!process.env.FOLIO_E2E_KEY)
  throw Error('Use the Playwright configuration to start this disposable server.')
const dir = await realpath(await mkdtemp(join(tmpdir(), 'folio-e2e-')))
const test = await config({
  PUBLIC_ORIGIN: 'http://127.0.0.1:4185',
  DATA_DIR: dir,
  SETUP_KEY: process.env.FOLIO_E2E_KEY,
  PORT: '4185',
  BACKUP_INTERVAL_HOURS: '0',
  MCP_ISSUER: 'https://issuer.example',
  MCP_JWKS: 'https://issuer.example/keys',
  MCP_RESOURCE: 'https://mcp.example/mcp',
})
const server = await createServer(test)
await server.listen({ host: '127.0.0.1', port: test.port })
let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  await server.close()
  await rm(dir, { recursive: true, force: true })
}
for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => void shutdown())
