import { parseArgs } from 'node:util'
import { homedir } from 'node:os'
import { join, resolve, relative, isAbsolute, basename, sep } from 'node:path'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { mcpBodyLimit } from './limits.ts'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { openRegistry } from '../../packages/storage/node-sql.ts'
import { NodeDisk } from '../../packages/storage/disk.ts'
import { FileVault } from '../../packages/storage/files.ts'
import { Catalogues } from '../../packages/search/catalogue.ts'
import { sha, id } from '../../packages/core/bytes.ts'
import { mcpServer } from './tools.ts'
import { approve, reject, undo, proposalSummary, previewProposal, type Audit } from './review.ts'
import { grants, folders, pending, type Session } from './access.ts'

const help =
  'Usage: node apps/mcp/main.ts --root /absolute/vault --folder Projects [--folder Another] [--permissions read,search] [--client name]. Use --all-folders to select the whole vault. Stop the client before using --review, --preview ID, --history, --approve ID --digest SHA256_FROM_PREVIEW, --reject ID or --undo ID with the same scope.'
function contains(parent: string, child: string) {
  const r = relative(parent, child)
  return !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep)
}
async function start() {
  process.umask(0o077)
  const args = parseArgs({
    options: {
      root: { type: 'string' },
      folder: { type: 'string', multiple: true },
      'all-folders': { type: 'boolean' },
      permissions: { type: 'string', default: 'read,search' },
      client: { type: 'string', default: 'local' },
      help: { type: 'boolean' },
      review: { type: 'boolean' },
      preview: { type: 'string' },
      history: { type: 'boolean' },
      approve: { type: 'string' },
      digest: { type: 'string' },
      reject: { type: 'string' },
      undo: { type: 'string' },
    },
  }).values
  if (args.help) {
    console.error(help)
    return
  }
  if (
    !args.root ||
    !isAbsolute(args.root) ||
    !!args.folder === !!args['all-folders'] ||
    args.folder?.includes('')
  )
    throw Error('Choose a root and explicit folders.')
  if ((args.approve !== undefined) !== (args.digest !== undefined))
    throw Error('Owner approval needs the digest returned by the preview.')
  if (args.approve !== undefined) {
    z.uuid().parse(args.approve)
    z.string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(args.digest)
  }
  const root = resolve(args.root)
  if (root === resolve(root, '..') || root === resolve(homedir()))
    throw Error('Choose a dedicated vault.')
  const disk = new NodeDisk(root)
  await disk.ready()
  const selected = folders.parse(args['all-folders'] ? [''] : args.folder).sort()
  const permissions = grants.parse(args.permissions.split(',').map((s) => s.trim())).sort()
  const name = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[\p{L}\p{N}_. -]+$/u)
    .parse(args.client)
  const state = join(homedir(), '.folio-mcp', await sha(root))
  if (contains(root, state) || contains(state, root)) throw Error('Choose a separate vault directory.')
  await mkdir(state, { recursive: true, mode: 0o700 })
  if ((await realpath(state)) !== state) throw Error('State directory cannot be a link.')
  const path = join(state, 'state.sqlite')
  try {
    if ((await lstat(path)).isSymbolicLink()) throw Error('Unsafe database path.')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  const db = openRegistry(path)
  let running = false
  try {
    db.sql.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;')
    const owner = 'local'
    let vault = db.one<{ id: string }>('SELECT id FROM vaults WHERE owner=?', owner)?.id
    if (!vault) {
      vault = id()
      db.tx(() => {
        db.run('INSERT INTO users VALUES (?,?,?,?)', owner, owner, null, Date.now())
        db.run('INSERT INTO vaults VALUES (?,?,?,?)', vault!, owner, basename(root), Date.now())
      })
    }
    const grantId = await sha(JSON.stringify([vault, name, selected, permissions]))
    const grant = {
      id: grantId,
      vault,
      name,
      folders: selected,
      permissions,
      paused: false,
      expires: Number.MAX_SAFE_INTEGER,
    }
    const service = new FileVault(vault, owner, db, disk)
    const session: Session = {
      bindings: [{ name: basename(root), service, current: () => grant }],
      indices: new Catalogues(),
    }
    const actions = [
      args.review,
      args.preview,
      args.history,
      args.approve,
      args.reject,
      args.undo,
    ].filter(Boolean)
    if (actions.length > 1) throw Error('Choose one review action.')
    const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))
    if (args.review) return print(pending(db, vault, grantId).map((p) => proposalSummary(db, p)))
    if (args.preview)
      return print(await previewProposal(session, db, vault, z.uuid().parse(args.preview)))
    if (args.history)
      return print(
        db.all<Audit>(
          'SELECT * FROM audits WHERE actor=? AND vault=? ORDER BY time DESC LIMIT 100',
          'ai:' + grantId,
          vault,
        ),
      )
    if (args.approve && args.digest)
      return print(await approve(session, db, vault, args.approve, args.digest))
    if (args.reject) {
      if (!pending(db, vault, grantId).some((p) => p.id === args.reject))
        throw Error('No matching request.')
      return print(reject(db, vault, z.uuid().parse(args.reject)))
    }
    if (args.undo) {
      if (
        !db.one(
          'SELECT id FROM audits WHERE vault=? AND actor=? AND id=?',
          vault,
          'ai:' + grantId,
          args.undo,
        )
      )
        throw Error('No matching change.')
      return print(await undo(service, z.uuid().parse(args.undo)))
    }
    const server = mcpServer(session)
    await server.connect(
      new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: mcpBodyLimit }),
    )
    running = true
    let closed = false
    const close = async () => {
      if (closed) return
      closed = true
      try {
        await server.close()
      } finally {
        db.close()
      }
    }
    process.stdin.once('end', close)
    process.once('SIGINT', close)
    process.once('SIGTERM', close)
  } finally {
    if (!running) db.close()
  }
}
start().catch(() => {
  process.exitCode = 1
  console.error(
    'Unable to open vault or complete review. Check path, permissions, revisions, pending review and exclusive use. ' +
      help,
  )
})
