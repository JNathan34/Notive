import { it, expect } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const run = promisify(execFile)
it('uses a real STDIO child with explicit scope, trusted approval and revision-safe undo', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'folio-stdio-')))
  const env = { HOME: home, USERPROFILE: home }
  const root = join(home, 'Vault'),
    file = join(root, 'Work', 'Architecture.md')
  const entry = resolve('apps/mcp/main.ts')
  const args = [
    entry,
    '--root',
    root,
    '--folder',
    'Work',
    '--client',
    'Node test',
    '--permissions',
    'read,search,edit',
  ]
  await mkdir(join(root, 'Work'), { recursive: true })
  await mkdir(join(root, 'Personal'))
  await writeFile(file, '# First version')
  await writeFile(join(root, 'Personal', 'private.md'), 'Outside scope')
  const cli = async (...extra: string[]) => {
    const { stdout } = await run(process.execPath, [...args, ...extra], {
      env: { ...process.env, ...env },
      timeout: 15000,
    })
    return JSON.parse(stdout)
  }
  try {
    const client = new Client({ name: 'stdio-fixture', version: '1.0.0' })
    const transport = new StdioClientTransport({ command: process.execPath, args, env, stderr: 'pipe' })
    let approvalId: string
    try {
      await client.connect(transport)
      const result = await client.callTool({ name: 'list_notes', arguments: {} })
      const { items } = result.structuredContent as {
        items: { path: string; id: string; revision: string }[]
      }
      expect(items.map((x) => x.path)).toEqual(['Work/Architecture.md'])
      const f = items[0]
      const proposal = await client.callTool({
        name: 'update_note',
        arguments: { id: f.id, expectedRevision: f.revision, text: '# Approved update' },
      })
      approvalId = String((proposal.structuredContent as { approvalId: string }).approvalId)
      expect(approvalId).toMatch(/^[0-9a-f-]+$/)
      expect(await readFile(file, 'utf8')).toBe('# First version')
    } finally {
      await client.close()
    }
    const pending = await cli('--review')
    expect(pending[0].id).toBe(approvalId)
    expect(pending[0].paths).toEqual(['Work/Architecture.md'])
    expect(pending[0].payload).toBeUndefined()
    const preview = await cli('--preview', approvalId)
    expect(preview.changes).toEqual([
      {
        action: 'replace',
        path: 'Work/Architecture.md',
        before: '# First version',
        after: '# Approved update',
      },
    ])
    await cli('--approve', approvalId)
    expect(await readFile(file, 'utf8')).toBe('# Approved update')
    const changes = await cli('--history')
    const edit = changes.find((v: { action: string }) => v.action === 'write')
    expect(edit).toBeDefined()
    await cli('--undo', edit.id)
    expect(await readFile(file, 'utf8')).toBe('# First version')
    expect(await readFile(join(root, 'Personal', 'private.md'), 'utf8')).toBe('Outside scope')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}, 60000)
