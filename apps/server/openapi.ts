import { z } from 'zod'
import { grantInput } from '../mcp/grants.ts'
import { removal } from './accounts.ts'
import { api } from './protocol.ts'
import { uploadSchema } from './uploads.ts'
import * as input from './inputs.ts'

type Method = 'GET' | 'POST' | 'PUT'
type Json = Record<string, unknown>
type Endpoint = {
  method: Method
  path: string
  group: string
  title: string
  body?: z.ZodType
  query?: z.ZodType
  transfer?: 'read' | 'write' | 'zip' | 'redirect'
  response?: z.ZodType
  anonymous?: boolean
  note?: string
}

const object = z.looseObject({})
const ok = z.object({ ok: z.literal(true) })
const identifier = z.object({ id: z.string(), name: z.string(), created: z.number().optional() })
const collection = z.object({ vaults: z.array(identifier) })
const session = z.object({
  user: z.string().optional(),
  needsSetup: z.boolean(),
  available: z.array(input.cloudKind),
  linked: z.array(input.deviceStart.shape.provider),
  hosted: z.boolean(),
  oidc: z.boolean().optional(),
})
const note = z.object({
  vaultId: z.string(),
  id: z.string(),
  path: z.string(),
  revision: z.string(),
  modified: z.number(),
  size: z.number(),
  source: z.string(),
})
const hit = z.object({
  id: z.string(),
  path: z.string(),
  score: z.number(),
  snippet: z.string(),
  terms: z.array(z.string()),
})
const results = (item: z.ZodType) =>
  z.looseObject({ items: z.array(item), nextOffset: z.number().int().nullable() })
const list = z.object({
  files: z.array(input.revision),
  removed: z.array(z.string()),
  complete: z.boolean(),
  folders: z.array(z.string()).optional(),
  incremental: z.boolean().optional(),
  cursor: z.string().optional(),
})
const checksum = { type: 'string', pattern: '^[a-f0-9]{64}$' }
const storage = '/cloud/{kind}'
const vault = '/vaults/{key}'

function endpoints() {
  const result: Endpoint[] = []
  const group =
    (name: string, prefix = '') =>
    (
      method: Method,
      path: string,
      title: string,
      opts: Omit<Endpoint, 'method' | 'path' | 'title' | 'group'> = {},
    ) => {
      result.push({ method, path: prefix + path, group: name, title, ...opts })
    }
  const account = group('Account')
  const device = group('Native sign-in', '/auth/device')
  device('POST', '/start', 'Begin a ten-minute device sign-in', {
    body: input.deviceStart,
    anonymous: true,
    response: z.object({
      ticket: z.string(),
      proof: z.string(),
      code: z.string(),
      expires: z.number(),
    }),
  })
  device('POST', '/details', 'Check a requested sign-in in the browser', {
    body: input.deviceDetails,
    anonymous: true,
    response: z.object({
      provider: input.deviceStart.shape.provider,
      platform: z.enum(['Windows', 'Android', 'iOS']),
      signedIn: z.boolean(),
      username: z.string().optional(),
      storageAccount: z.string().optional(),
      linked: z.boolean(),
      hosted: z.boolean(),
      expires: z.number(),
    }),
  })
  device('POST', '/approve', 'Approve a device from a signed-in browser with the matching code', {
    body: input.deviceApprove,
    response: ok,
  })
  device('POST', '/poll', 'Redeem a device approval once or cancel it', {
    body: input.devicePoll,
    anonymous: true,
    response: z.object({
      state: z.enum(['cancelled', 'approved', 'pending']),
      token: z.string().optional(),
      expires: z.number().optional(),
    }),
  })
  account('GET', '/setup', 'Inspect setup and sign-in state', { anonymous: true, response: session })
  account('POST', '/setup', 'Create the first administrator', {
    anonymous: true,
    body: input.first,
    response: session,
  })
  account('POST', '/auth/login', 'Start a password session', {
    anonymous: true,
    body: input.login,
    response: session,
  })
  account('POST', '/auth/logout', 'End this session', { response: ok })
  account('POST', '/auth/revoke-all', 'End all sessions for this account', { response: ok })
  account('GET', '/auth/account', 'Read the current account, providers and vaults')
  account('POST', '/auth/password', 'Change the local password', {
    body: input.changePassword,
    response: ok,
  })
  account(
    'POST',
    '/auth/delete',
    'Remove an account after recent authentication and ownership checks',
    { body: removal },
  )
  account('POST', '/auth/oidc/authorize', 'Start optional login or identity linking', {
    anonymous: true,
    body: input.start,
    note: 'Link mode requires a signed-in local account and a current password.',
  })
  account('POST', '/auth/oidc/unlink', 'Disconnect the linked identity', {
    body: input.unlink,
    response: ok,
  })
  account('GET', '/auth/oidc/callback', 'Complete the identity redirect', {
    anonymous: true,
    transfer: 'redirect',
  })
  account('GET', '/status', 'Read authenticated server diagnostics')
  const cloud = group('Storage accounts', storage)
  cloud('POST', '/authorize', 'Start sign-in or renew access', {
    anonymous: true,
    body: input.consent,
    note: 'A local session is required unless provider enrolment is enabled. Callback state is bound to the browser.',
  })
  cloud('GET', '/callback', 'Complete provider authorization', {
    anonymous: true,
    transfer: 'redirect',
  })
  cloud('POST', '/disconnect', 'Remove tokens and disable matching backup jobs', {
    response: ok.extend({ signedOut: z.boolean() }),
    note: 'Removing the last hosted login revokes sessions. A hashed identity permits recovery after fresh consent with the same account.',
  })
  cloud('GET', '/vaults', 'List accessible application vaults', { response: collection })
  cloud('POST', '/vaults', 'Create an empty provider vault', {
    body: input.cloudFolder,
    response: identifier,
  })
  const roots = group('Vaults')
  roots('GET', '/vaults', 'List owned server vaults', { response: collection })
  roots('POST', '/vaults', 'Create a server vault', { body: input.named, response: identifier })
  const notes = group('Vaults', vault)
  notes('GET', '/settings', 'Read format, storage and retention')
  notes('GET', '/notes', 'List Markdown files', { query: input.page, response: results(note) })
  notes('GET', '/notes/{target}', 'Read one Markdown file', {
    response: note.extend({ text: z.string() }),
  })
  notes('POST', '/notes', 'Create a note without replacing an existing file', {
    body: input.createNote,
    response: note,
  })
  notes('PUT', '/notes/{target}', 'Change the current revision of a note', {
    body: input.replaceNote,
    response: note,
  })
  notes('GET', '/folders', 'List folders', { query: input.page, response: results(z.string()) })
  notes('GET', '/attachments', 'List non-Markdown files', {
    query: input.page,
    response: results(note),
  })
  notes('GET', '/search', 'Search the server vault', { query: input.search, response: results(hit) })
  notes('GET', '/graph', 'List note links', {
    query: input.page,
    response: results(note.extend({ outgoing: z.array(z.string()).max(500) })),
  })
  notes('GET', '/audit', 'Read vault activity', { query: input.page, response: results(object) })
  const backup = group('Backups', vault + '/backups')
  backup('GET', '', 'List snapshots and the last backup status', {
    query: input.page,
    response: results(object),
  })
  backup('POST', '', 'Create a verified archive', { body: input.empty })
  backup('GET', '/{target}', 'Download a verified archive', { transfer: 'zip' })
  backup('POST', '/{target}/restore', 'Restore into a new vault', {
    body: input.named,
    response: identifier,
  })
  backup('GET', '/destinations', 'List cloud backup targets')
  backup('POST', '/destinations', 'Change automatic cloud backup settings', { body: input.destination })
  backup('POST', '/{target}/copy', 'Copy a snapshot to storage and verify it', { body: input.choice })
  const grants = group('AI Connections', vault + '/ai')
  grants('GET', '', 'Read grants, pending requests and recent AI changes')
  grants('POST', '/connections', 'Grant an assistant access to selected folders', { body: grantInput })
  grants('POST', '/connections/{target}', 'Pause, resume or revoke a grant', { body: input.state })
  grants(
    'POST',
    '/requests/{target}',
    'Compare a proposal, then reject it or approve the displayed version',
    {
      body: input.decision,
    },
  )
  grants('POST', '/undo/{target}', 'Undo an AI change if its revision still matches', {
    body: input.confirmation,
  })
  const matched = 'Omit both id and rev to create a file. Provide both to replace the exact revision.'
  for (const root of [vault, storage + vault]) {
    const sync = group(root === vault ? 'Server sync' : 'Cloud sync', root)
    sync('GET', '/health', 'Check account identity, supported operations and available space')
    sync('POST', '/sync/list', 'Read a complete listing or changes since a cursor', {
      body: input.listing,
      response: list,
    })
    sync('POST', '/sync/read', 'Read and verify the requested revision', {
      body: input.body,
      transfer: 'read',
    })
    sync('PUT', '/sync/write', 'Write a file up to 96 MiB', {
      query: input.query,
      transfer: 'write',
      response: input.revision,
      note: matched,
    })
    sync('POST', '/sync/move', 'Move a file without replacing a different one', {
      body: input.move,
      response: input.revision,
    })
    sync('POST', '/sync/trash', 'Move a revision to recoverable trash', {
      body: input.change,
      response: ok,
    })
    sync('POST', '/folders', 'Create a folder', { body: input.folder, response: ok })
    sync('POST', '/history', 'List available provider revisions', {
      body: input.body,
      response: z.array(input.revision),
    })
    sync('POST', '/transfers', 'Start or resume a 4 to 96 MiB upload', {
      body: uploadSchema,
      note: matched,
      response: z.object({ token: z.uuid(), received: z.array(z.number().int()) }),
    })
    sync('PUT', '/transfers/{token}/{part}', 'Stage an immutable part of up to 2 MiB', {
      transfer: 'write',
      response: z.object({ part: z.number().int() }),
    })
    sync('POST', '/transfers/{token}/finish', 'Verify assembled bytes and publish the file', {
      body: uploadSchema,
      response: input.revision,
    })
  }
  return result
}

function schema(model: z.ZodType): Json {
  const data: Json = z.toJSONSchema(model, { io: 'input', target: 'draft-2020-12' })
  delete data.$schema
  return data
}
function json(model: z.ZodType = object) {
  return { 'application/json': { schema: schema(model) } }
}
const binary = (type: string) => ({ [type]: { schema: { type: 'string', format: 'binary' } } })

function operation(e: Endpoint) {
  const callback = e.transfer === 'redirect'
  const params: Json[] = callback ? [] : [{ $ref: '#/components/parameters/AppClient' }]
  for (const match of e.path.matchAll(/\{(\w+)\}/g)) {
    const name = match[1]
    const model =
      name === 'kind'
        ? input.cloudKind
        : name === 'part'
          ? input.partIndex
          : name === 'key' && e.path.startsWith(storage)
            ? input.opaque
            : z.uuid()
    params.push({ name, in: 'path', required: true, schema: schema(model) })
  }
  if (e.query) {
    const q = schema(e.query)
    for (const [name, s] of Object.entries(q.properties as Json))
      params.push({
        in: 'query',
        name,
        required: (q.required as string[] | undefined)?.includes(name) ?? false,
        schema: s,
      })
  }
  if (e.transfer === 'write')
    params.push({ in: 'header', name: 'X-Content-SHA256', required: true, schema: checksum })
  if (e.path.startsWith(storage + '/vaults') || e.path === storage + '/disconnect') {
    params.push({
      in: 'header',
      name: 'X-Folio-Account',
      required: true,
      schema: checksum,
      description:
        'SHA-256 of provider, a colon and the linked account identifier. Missing bindings return 428.',
    })
    params.push({
      in: 'header',
      name: 'X-Folio-Link',
      required: false,
      schema: checksum,
      description: 'Link fingerprint from the broker. Include it for existing replicas.',
    })
  }
  const content =
    e.transfer === 'write' ? binary('application/octet-stream') : e.body ? json(e.body) : undefined
  const success = callback
    ? {
        description: 'Return to the application after processing browser-bound state.',
        headers: { Location: { schema: { type: 'string' } } },
      }
    : {
        description: 'Operation succeeded',
        ...(e.transfer === 'read' ? { headers: { 'X-Content-SHA256': { schema: checksum } } } : {}),
        content:
          e.transfer === 'read'
            ? binary('application/octet-stream')
            : e.transfer === 'zip'
              ? binary('application/zip')
              : json(e.response),
      }
  return {
    summary: e.title,
    tags: [e.group],
    operationId: e.method.toLowerCase() + e.path.replace(/[{}]/g, '').replaceAll(/[/-]/g, '_'),
    ...(e.note ? { description: e.note } : {}),
    ...(e.anonymous ? { security: [] } : {}),
    parameters: params,
    ...(content ? { requestBody: { required: true, content } } : {}),
    responses: {
      [callback ? '302' : '200']: success,
      default: { $ref: '#/components/responses/Failure' },
    },
  }
}
export function openApi() {
  const paths: Record<string, Record<string, ReturnType<typeof operation>>> = {}
  for (const e of endpoints()) {
    const item = (paths[e.path] ??= {})
    const method = e.method.toLowerCase()
    if (item[method]) throw Error('Duplicate API operation')
    item[method] = operation(e)
  }
  return {
    openapi: '3.1.2',
    info: {
      title: 'Notive private HTTP API',
      version: '1.3.0',
      description:
        'Browser sessions use HTTP-only cookies. Native sessions use origin-bound bearer credentials over HTTPS. Browser-only routes include account changes and device approval. Each callback requires browser-bound state. OIDC requires operator configuration.',
    },
    servers: [{ url: api }],
    security: [{ Session: [] }, { LocalSession: [] }, { DeviceSession: [] }],
    paths,
    components: {
      securitySchemes: {
        DeviceSession: {
          type: 'http',
          scheme: 'bearer',
          description: 'Native devices only. App session, never a provider access token.',
        },
        Session: { type: 'apiKey', in: 'cookie', name: '__Host-folio-session' },
        LocalSession: {
          type: 'apiKey',
          in: 'cookie',
          name: 'folio-local-session',
          description: 'Loopback development only.',
        },
      },
      parameters: {
        AppClient: {
          name: 'X-Folio-Client',
          in: 'header',
          required: true,
          schema: { type: 'string', const: '1' },
        },
      },
      responses: {
        Failure: {
          description:
            'Request denied, validation rejected or storage unavailable. Retry only transient failures. A stale revision requires a new comparison.',
          headers: { 'Retry-After': { schema: { type: 'string' } } },
          content: json(z.object({ error: z.number().int(), message: z.string() })),
        },
      },
    },
  }
}
export function operationKeys() {
  return endpoints()
    .map(({ method, path }) => method + ' ' + api + path.replace(/\{(\w+)\}/g, ':$1'))
    .sort()
}
