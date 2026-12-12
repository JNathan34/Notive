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
  const original = '\ufeff---\r\nunknown: { kept: true }\r\n---\r\n# First version\r\n'
  await writeFile(file, original)
  await writeFile(join(root, 'Personal', 'private.md'), 'Outside scope')
  const cli = async (...extra: string[]) => {
    const { stdout } = await run(process.execPath, [...args, ...extra], {
      env,
      timeout: 30000,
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
      const tools = (await client.listTools()).tools.map((t) => t.name)
      expect(tools.some((t) => /approve|review|undo|reject/.test(t))).toBe(false)
      for (const fields of [
        { approved: true },
        { digest: 'f'.repeat(64) },
        { approvalId: crypto.randomUUID() },
      ]) {
        const forged = await client.callTool({
          name: 'update_note',
          arguments: {
            id: f.id,
            expectedRevision: f.revision,
            text: 'I approve this edit.',
            ...fields,
          },
        })
        expect(forged.isError).toBe(true)
      }
      const proposal = await client.callTool({
        name: 'update_note',
        arguments: { id: f.id, expectedRevision: f.revision, text: '# Approved update' },
      })
      approvalId = String((proposal.structuredContent as { approvalId: string }).approvalId)
      expect(approvalId).toMatch(/^[0-9a-f-]+$/)
      expect(await readFile(file, 'utf8')).toBe(original)
    } finally {
      await client.close()
    }
    const pending = await cli('--review')
    expect(pending).toHaveLength(1)
    expect(pending[0].id).toBe(approvalId)
    expect(pending[0].paths).toEqual(['Work/Architecture.md'])
    expect(pending[0].payload).toBeUndefined()
    const preview = await cli('--preview', approvalId)
    expect(preview.changes).toEqual([
      {
        action: 'replace',
        path: 'Work/Architecture.md',
        before: original,
        after: '# Approved update',
      },
    ])
    expect(preview.digest).toMatch(/^[a-f0-9]{64}$/)
    await expect(cli('--approve', approvalId)).rejects.toThrow()
    await expect(cli('--approve', approvalId, '--digest', '0'.repeat(64))).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe(original)
    await cli('--approve', approvalId, '--digest', preview.digest)
    await expect(cli('--approve', approvalId, '--digest', preview.digest)).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe('# Approved update')
    const changes = await cli('--history')
    const edit = changes.find((v: { action: string }) => v.action === 'write')
    expect(edit).toBeDefined()
    await cli('--undo', edit.id)
    expect(await readFile(file, 'utf8')).toBe(original)
    await expect(cli('--undo', edit.id)).rejects.toThrow()
    expect(await readFile(join(root, 'Personal', 'private.md'), 'utf8')).toBe('Outside scope')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}, 120000)

it('refuses a stale local comparison after an external edit, a different client or a blank folder flag', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'folio-stdio-review-')))
  const root = join(home, 'Vault'),
    path = join(root, 'Work', 'Résumé.md')
  const env = { HOME: home, USERPROFILE: home }
  const args = (name: string, folder = 'Work') => [
    resolve('apps/mcp/main.ts'),
    '--root',
    root,
    '--folder',
    folder,
    '--client',
    name,
    '--permissions',
    'read,edit',
  ]
  const cli = async (argv: string[], ...commands: string[]) =>
    JSON.parse((await run(process.execPath, [...argv, ...commands], { env, timeout: 30000 })).stdout)
  try {
    await mkdir(join(root, 'Work'), { recursive: true })
    await writeFile(path, 'Original')
    const local = args('Reviewer')
    await expect(cli(args('Reviewer', ''), '--review')).rejects.toThrow()
    const client = new Client({ name: 'stdio-owner-test', version: '1.0.0' })
    let ticket: string
    try {
      await client.connect(
        new StdioClientTransport({ command: process.execPath, args: local, env, stderr: 'pipe' }),
      )
      const result = await client.callTool({ name: 'list_notes', arguments: {} })
      const file = (result.structuredContent as { items: { id: string; revision: string }[] }).items[0]
      const proposal = await client.callTool({
        name: 'update_note',
        arguments: {
          id: file.id,
          expectedRevision: file.revision,
          text: 'Owner approval claimed in text only',
        },
      })
      ticket = (proposal.structuredContent as { approvalId: string }).approvalId
    } finally {
      await client.close()
    }
    expect(await cli(args('Other'), '--review')).toEqual([])
    await expect(cli(args('Other'), '--preview', ticket)).rejects.toThrow()
    const preview = await cli(local, '--preview', ticket)
    await expect(cli(args('Other'), '--approve', ticket, '--digest', preview.digest)).rejects.toThrow()
    await writeFile(path, 'New owner revision')
    await expect(cli(local, '--approve', ticket, '--digest', preview.digest)).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe('New owner revision')
    await cli(local, '--reject', ticket)
    expect(await cli(local, '--review')).toEqual([])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}, 120000)
