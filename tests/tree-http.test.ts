import { expect, it } from 'vitest'
import { calculatePKCECodeChallenge } from 'oauth4webapi'
import { api } from '../apps/server/protocol.ts'
import { id, sha } from '../packages/core/bytes.ts'
import { cloudCapabilities, HttpProvider, verifiedRead } from '../packages/providers/index.ts'
import { accountTransport, json } from '../packages/providers/http.ts'
import { threshold } from '../packages/providers/upload.ts'
import { appTransport, origin, site } from './server-fixture.ts'
import { checkDisconnect } from '../scripts/live-cloud.ts'

// Exercise one existing vault and one attachment through Fastify. No request
// leaves this process. Unrecognised endpoints fail instead of hitting the network.
type Kind = 'google' | 'onedrive'
const account = 'synthetic-drive'
const filename = 'Résumé 旅.bin'
const appFolder = 'application'
const vault = 'sample'
const attachment = 'binary'
const graphRoot = '/v1.0/me/drive'
const gRoot = '/drive/v3'
const googleScope = 'https://www.googleapis.com/auth/drive.file'
const msScope = 'https://graph.microsoft.com/Files.ReadWrite.AppFolder'

function service(kind: Kind) {
  const google = kind === 'google'
  const secret = id(),
    client = id(),
    refresh = id()
  const tokenEndpoint = google
    ? 'https://oauth2.googleapis.com/token'
    : 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
  let access = id(),
    rev = 0,
    current: Blob | undefined
  const controls = { challenge: '', renewals: 0, expired: false, revoked: false, downloads: 0 }
  function metadata(key: string) {
    const modified = '2026-01-01T00:00:00Z'
    const file = key === attachment
    const name = file ? filename : key
    const parent = file ? vault : key === vault ? appFolder : key === appFolder ? 'drive' : 'foreign'
    const size = file ? current!.size : 0
    const version = String(file ? rev : 1)
    return google
      ? {
          id: key,
          name,
          size: String(size),
          version,
          modifiedTime: modified,
          parents: [parent],
          mimeType: file ? 'application/octet-stream' : 'application/vnd.google-apps.folder',
        }
      : {
          id: key,
          name,
          size,
          eTag: '"rev-' + version + '"',
          lastModifiedDateTime: modified,
          parentReference: { id: parent, driveId: account },
          ...(file ? { file: {} } : { folder: {} }),
        }
  }
  const upload = google
    ? 'https://www.googleapis.com/upload/drive/v3/files?upload_id=synthetic'
    : 'https://upload.1drv.com/session'
  const download = 'https://tenant.sharepoint.com/download'
  const upstream: typeof fetch = async (input, init) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    if (req.headers.has('cookie') || url.protocol !== 'https:') throw Error('Unexpected request')
    if (url.href === tokenEndpoint) {
      const form = new URLSearchParams(await req.text())
      if (form.get('client_id') !== client || form.get('client_secret') !== secret)
        throw Error('Wrong confidential client.')
      if (controls.revoked) return Response.json({ error: 'invalid_grant' }, { status: 400 })
      if (form.get('grant_type') === 'authorization_code') {
        if ((await calculatePKCECodeChallenge(form.get('code_verifier')!)) !== controls.challenge)
          throw Error('Incorrect code verifier.')
      } else {
        if (form.get('grant_type') !== 'refresh_token' || form.get('refresh_token') !== refresh)
          throw Error('Unexpected OAuth exchange.')
        controls.renewals++
        controls.expired = false
      }
      access = id()
      return Response.json({
        token_type: 'Bearer',
        access_token: access,
        refresh_token: refresh,
        expires_in: 3600,
        scope: google ? googleScope : 'Files.ReadWrite.AppFolder',
      })
    }
    const signed = !google && (url.href === upload || url.href === download)
    if (signed) {
      if (req.headers.has('authorization') || req.redirect !== 'error')
        throw Error('Unsafe signed transfer')
    } else {
      if (
        url.host !== (google ? 'www.googleapis.com' : 'graph.microsoft.com') ||
        req.headers.get('authorization') !== 'Bearer ' + access ||
        req.redirect !== 'manual'
      )
        throw Error('Invalid provider credentials or host.')
      if (controls.expired || controls.revoked) return new Response(null, { status: 401 })
    }
    if (url.href === upload && req.method === 'PUT') {
      const data = await req.blob()
      expect(req.headers.get('content-range')).toBe('bytes 0-' + (data.size - 1) + '/' + data.size)
      current = data
      rev++
      return Response.json(metadata(attachment), { status: 201 })
    }
    const path = url.pathname
    if (google && path === gRoot + '/about')
      return Response.json({
        user: { permissionId: account },
        storageQuota: { limit: '100000000', usage: '5' },
      })
    if (!google && path === graphRoot + '/special/approot') return Response.json(metadata(appFolder))
    if (google && path === gRoot + '/changes/startPageToken')
      return Response.json({ startPageToken: String(rev) })
    if (google && path === gRoot + '/changes')
      return Response.json({ changes: [{ fileId: attachment }], newStartPageToken: String(rev) })
    if (!google && path === graphRoot + '/items/sample/delta')
      return new Response(null, { status: 403 })
    if (req.method === 'GET' && (google ? path === gRoot + '/files' : path.endsWith('/children'))) {
      const query = url.searchParams.get('q') ?? ''
      if (google && query.includes("key='folioHome'"))
        return Response.json({ files: [metadata(appFolder)] })
      const parent = google ? /^'([^']+)' in parents/.exec(query)?.[1] : path.split('/').at(-2)
      if (parent !== appFolder && parent !== vault) throw Error('Unknown folder')
      const rows = parent === appFolder ? [metadata(vault)] : current ? [metadata(attachment)] : []
      return Response.json(google ? { files: rows } : { value: rows })
    }
    if ((google && url.searchParams.get('alt') === 'media') || (!google && url.href === download)) {
      controls.downloads++
      return new Response(current)
    }
    if (!google && path === graphRoot + '/items/binary/content') {
      expect(req.headers.get('if-match')).toBe('"rev-' + rev + '"')
      return new Response(null, { status: 302, headers: { location: download } })
    }
    if (req.method === 'GET') {
      const key = path.split('/').at(-1)!
      if ([vault, attachment, 'outside'].includes(key)) return Response.json(metadata(key))
    }
    if (google && path === '/upload/drive/v3/files' && req.method === 'POST') {
      expect(url.searchParams.get('uploadType')).toBe('resumable')
      expect(await req.json()).toMatchObject({ name: filename, parents: [vault] })
      return new Response(null, { headers: { location: upload } })
    }
    if (
      !google &&
      path === graphRoot + '/items/sample:/' + encodeURIComponent(filename) + ':/createUploadSession'
    ) {
      expect(req.method).toBe('POST')
      expect(await req.json()).toEqual({
        item: { name: filename, '@microsoft.graph.conflictBehavior': 'fail' },
      })
      return Response.json({ uploadUrl: upload })
    }
    throw Error('Unexpected synthetic service endpoint')
  }
  return {
    controls,
    upstream,
    env: {
      HOSTED_CLOUD: 'true',
      [kind.toUpperCase() + '_CLIENT_ID']: client,
      [kind.toUpperCase() + '_CLIENT_SECRET']: secret,
    },
    external(bytes: Blob) {
      rev++
      current = bytes
    },
    bytes() {
      return current
    },
  }
}

it.each(['google', 'onedrive'] as const)(
  'hosts a simulated %s session, staged transfer, external edit and renewal across a server restart',
  async (kind) => {
    const remote = service(kind)
    const original = globalThis.fetch
    globalThis.fetch = remote.upstream
    let setup: Awaited<ReturnType<typeof site>> | undefined
    try {
      const s = (setup = await site(remote.env))
      let server = s.app
      const prefix = '/cloud/' + kind
      const begin = await server.inject({
        method: 'POST',
        url: api + prefix + '/authorize',
        headers: s.headers,
        payload: { returnOrigin: origin },
      })
      expect(begin.statusCode).toBe(200)
      const auth = new URL(begin.json().url)
      expect(auth.host).toBe(kind === 'google' ? 'accounts.google.com' : 'login.microsoftonline.com')
      const query = auth.searchParams
      expect(query.get('scope')).toBe(kind === 'google' ? googleScope : 'offline_access ' + msScope)
      if (kind === 'google') expect(query.get('access_type')).toBe('offline')
      expect(query.get('code_challenge_method')).toBe('S256')
      expect(query.get('redirect_uri')).toBe(origin + api + prefix + '/callback')
      remote.controls.challenge = query.get('code_challenge')!
      const binding = begin.cookies[0]
      const returned = await server.inject({
        url:
          api + prefix + '/callback?' + new URLSearchParams({ code: id(), state: query.get('state')! }),
        headers: { cookie: binding.name + '=' + binding.value },
      })
      expect(returned.headers.location).toBe('/?connected=' + kind)
      const session = returned.cookies.find((c) => c.name === 'folio-local-session')!
      const send = appTransport(() => server, session.name + '=' + session.value)
      const link = await json<{ account: string; link: string }>(
        origin,
        prefix + '/authorize',
        { returnOrigin: origin },
        send,
      )
      expect(link.account).toBe(account)
      const bound = accountTransport(kind, account, send, link.link)
      expect(await json(origin, prefix + '/vaults', undefined, bound)).toEqual({
        vaults: [{ id: vault, name: vault }],
      })
      const open = (root: string) =>
        new HttpProvider(
          { origin, root, account, provider: kind, linkId: link.link },
          cloudCapabilities[kind],
          send,
        )
      await expect(open('outside').health()).rejects.toMatchObject({ status: 404 })
      const p = open(vault)
      const initial = await p.list()
      expect(initial.files).toHaveLength(0)
      const bytes = new Blob([new Uint8Array(threshold).fill(37), '日本語'])
      const file = await p.write(filename, bytes, undefined, id())
      expect(file.path).toBe(filename)
      expect((await verifiedRead(p, file)).hash).toBe(await sha(bytes))
      expect(remote.controls.downloads).toBe(1)
      server = await s.restart()
      remote.controls.expired = true
      expect((await p.health()).account).toBe(account)
      expect(remote.controls.renewals).toBe(1)
      const other = new Blob(['external edit'])
      remote.external(other)
      await expect(p.write(filename, bytes, file, id())).rejects.toMatchObject({ status: 412 })
      const changed = await p.list(initial.cursor)
      expect(changed.files).toHaveLength(1)
      expect((await verifiedRead(p, changed.files[0])).hash).toBe(await sha(other))
      remote.controls.revoked = true
      await expect(p.health()).rejects.toMatchObject({ status: 401 })
      remote.controls.revoked = false
      const roots = [{ id: vault, name: vault }]
      await expect(checkDisconnect(p, bound, roots, async () => false)).rejects.toThrow(/declined/)
      await expect(
        checkDisconnect(p, bound, [{ id: vault, name: 'Other' }], async () => true),
      ).rejects.toThrow(/Only vaults/)
      await checkDisconnect(p, bound, roots, async () => true)
      await expect(p.health()).rejects.toMatchObject({ status: 401 })
      expect(remote.bytes()).toBe(other)
    } finally {
      globalThis.fetch = original
      await setup?.close()
    }
  },
  60000,
)
