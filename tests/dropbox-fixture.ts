import { calculatePKCECodeChallenge } from 'oauth4webapi'
import { id, sha } from '../packages/core/bytes.ts'
import { leaf } from '../packages/security/paths.ts'

// A network-free App Folder fixture for the broker and device API. It only
// handles the routes used by the disposable storage check. All other calls fail.
type Folder = { '.tag': 'folder'; name: string; id: string; path_display: string }
type Meta = {
  '.tag': 'file'
  name: string
  id: string
  path_display: string
  size: number
  rev: string
  server_modified: string
  content_hash: string
}
const notFound = () => Response.json({ error_summary: 'path/not_found/' }, { status: 409 })
const conflict = () => Response.json({ error_summary: 'path/conflict/' }, { status: 409 })
function folder(path: string): Folder {
  return { '.tag': 'folder', id: 'id:' + id(), name: leaf(path), path_display: path }
}
const header = (f: Meta) =>
  JSON.stringify(f).replace(
    /[^\x20-\x7e]/g,
    (s) => '\\u' + s.charCodeAt(0).toString(16).padStart(4, '0'),
  )
async function hash(data: Blob) {
  const sums: ArrayBuffer[] = []
  for (let i = 0; i < data.size; i += 4194304)
    sums.push(await crypto.subtle.digest('SHA-256', await data.slice(i, i + 4194304).arrayBuffer()))
  return sha(new Blob(sums))
}
export class DropboxFixture {
  readonly account = 'dbid:' + id()
  readonly client = id()
  readonly secret = id()
  readonly refresh = id()
  readonly root = folder('/Trial')
  readonly folders = new Map<string, Folder>()
  readonly history = new Map<string, Meta[]>()
  readonly files = new Map<string, { data: Blob; meta: Meta }>()
  private access = id()
  challenge = ''
  renewed = 0
  rejected = 0
  revoked = false
  created = false
  moves = 0
  deleted = 0
  private cursor = 0
  private token(data: URLSearchParams) {
    if (data.get('client_id') !== this.client || data.get('client_secret') !== this.secret)
      throw Error('Wrong client')
    return { access_token: this.access, token_type: 'bearer', expires_in: 3600 }
  }
  private async exchange(request: Request) {
    const form = new URLSearchParams(await request.text())
    if (form.get('grant_type') === 'authorization_code') {
      if (
        this.challenge === '' ||
        (await calculatePKCECodeChallenge(form.get('code_verifier')!)) !== this.challenge
      )
        throw Error('Invalid PKCE')
      return Response.json({ ...this.token(form), refresh_token: this.refresh })
    }
    if (form.get('grant_type') !== 'refresh_token' || form.get('refresh_token') !== this.refresh)
      throw Error('Unexpected renewal')
    if (this.revoked) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    this.access = id()
    this.renewed++
    return Response.json(this.token(form))
  }
  private async content(action: string, request: Request) {
    const arg = JSON.parse(request.headers.get('Dropbox-API-Arg') ?? '{}')
    if (!arg.path?.startsWith('/Trial/')) throw Error('Invalid content path')
    const old = this.files.get(arg.path)
    if (action === 'download') {
      if (!old) return notFound()
      return new Response(old.data, { headers: { 'Dropbox-API-Result': header(old.meta) } })
    }
    if (action !== 'upload' || arg.autorename !== false || !arg.strict_conflict)
      throw Error('Unsafe upload request')
    if (arg.mode === 'add') {
      if (old) return conflict()
    } else if (!old || arg.mode['.tag'] !== 'update' || arg.mode.update !== old.meta.rev)
      return conflict()
    const data = await request.blob()
    if ((await hash(data)) !== arg.content_hash) throw Error('Digest mismatch')
    const meta: Meta = {
      '.tag': 'file',
      id: old?.meta.id ?? 'id:' + id(),
      rev: id(),
      path_display: arg.path,
      name: leaf(arg.path),
      content_hash: arg.content_hash,
      size: data.size,
      server_modified: new Date().toISOString(),
    }
    this.files.set(arg.path, { meta, data })
    this.history.set(meta.id, [meta, ...(this.history.get(meta.id) ?? [])])
    this.cursor++
    return Response.json(meta)
  }
  fetch: typeof fetch = async (input, init) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    if (req.method !== 'POST' || url.protocol !== 'https:' || req.headers.has('cookie'))
      throw Error('Unexpected provider request')
    if (url.href === 'https://api.dropboxapi.com/oauth2/token') return this.exchange(req)
    if (req.headers.get('authorization') !== 'Bearer ' + this.access || this.revoked)
      return Response.json({ error_summary: 'expired_access_token/' }, { status: 401 })
    const action = url.pathname.split('/').at(-1)!
    if (url.host === 'content.dropboxapi.com') return this.content(action, req)
    if (url.host !== 'api.dropboxapi.com') throw Error('Network disabled in Dropbox fixture')
    const body = (await req.json()) ?? {}
    if (action === 'get_current_account') return Response.json({ account_id: this.account })
    if (this.renewed === 0) {
      this.rejected++
      return Response.json({ error_summary: 'expired_access_token/' }, { status: 401 })
    }
    if (action === 'get_space_usage')
      return Response.json({ allocation: { allocated: 2 ** 30 }, used: 400 })
    if (action === 'create_folder_v2') {
      if (body.path === '/Trial' && !this.created) {
        this.created = true
        return Response.json({ metadata: this.root })
      }
      if (this.folders.has(body.path)) return conflict()
      if (!body.path.startsWith('/Trial/')) throw Error('Invalid subfolder path')
      const entry = folder(body.path)
      this.folders.set(body.path, entry)
      this.cursor++
      return Response.json({ metadata: entry })
    }
    if (action === 'get_metadata') {
      if (this.created && body.path === this.root.id) return Response.json(this.root)
      const record = this.files.get(body.path)?.meta ?? this.folders.get(body.path)
      return record ? Response.json(record) : notFound()
    }
    if (action === 'list_folder' || action === 'continue') {
      if (body.path === '')
        return Response.json({
          entries: this.created ? [this.root] : [],
          has_more: false,
          cursor: 'roots',
        })
      if (body.path !== this.root.id && !/^v\d+$/.test(body.cursor)) return notFound()
      return Response.json({
        entries: [...this.folders.values(), ...[...this.files.values()].map((f) => f.meta)],
        has_more: false,
        cursor: 'v' + this.cursor,
      })
    }
    if (action === 'list_revisions' && body.mode === 'id')
      return Response.json({ entries: this.history.get(body.path) })
    if (action === 'move_v2') {
      const source = [...this.files.values()].find((f) => f.meta.id === body.from_path)
      if (!source) return notFound()
      if (!body.to_path.startsWith('/Trial/') || this.files.has(body.to_path)) return conflict()
      this.files.delete(source.meta.path_display)
      source.meta = { ...source.meta, path_display: body.to_path, name: leaf(body.to_path) }
      this.files.set(body.to_path, source)
      this.moves++
      this.cursor++
      return Response.json({ metadata: source.meta })
    }
    if (action === 'delete_v2') {
      const file = this.files.get(body.path)
      if (!file || body.parent_rev !== file.meta.rev) return conflict()
      this.files.delete(body.path)
      this.deleted++
      this.cursor++
      return Response.json({ metadata: file.meta })
    }
    throw Error('Unimplemented fixture action ' + action)
  }
}
