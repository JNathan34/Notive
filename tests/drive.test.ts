import { expect, it, vi } from 'vitest'
import { GoogleAccount } from '../packages/providers/google.ts'
import { OneDriveAccount, signedTransfer } from '../packages/providers/onedrive.ts'
import type { Send } from '../packages/providers/cloud.ts'
import { cloudItem } from '../packages/providers/tree.ts'

it('identifies invalid cloud fields without including private metadata', () => {
  const file = {
    id: 'doc',
    name: 'Private.md',
    folder: false,
    parent: 'vault',
    rev: 'private',
    size: 1,
    modified: 1,
  }
  for (const [patch, label] of [
    [{ name: 'Private-e\u0301.md' }, 'file names'],
    [{ rev: 'private\n' }, 'file revision'],
    [{ modified: NaN }, 'file modification time'],
    [{ size: -1 }, 'file size'],
    [{ hash: 'private' }, 'file checksum'],
    [{ folder: true, modified: NaN }, 'folder modification time'],
  ] as const) {
    const check = () => cloudItem({ ...file, ...patch })
    expect(check).toThrow(label)
    expect(check).not.toThrow(/private/i)
  }
})

it('allows only the exact personal OneDrive transfer origin without forwarding secrets or redirects', async () => {
  const send = vi.fn(async (_url: URL, _init: RequestInit) => new Response('ok'))
  vi.stubGlobal('fetch', send)
  const host = 'my.microsoftpersonalcontent.com'
  try {
    for (const bad of [
      'http://' + host,
      'https://' + host + '.example.org',
      'https://other.' + host,
      'https://microsoftpersonalcontent.com',
      'https://other.microsoftpersonalcontent.com',
      'https://' + host + '@example.org',
      'https://user@' + host,
      'https://' + host + ':444',
      'https://' + host + '/#untrusted',
    ])
      await expect(signedTransfer(bad, {})).rejects.toMatchObject({ status: 502 })
    expect(send).not.toHaveBeenCalled()
    const url = 'https://' + host + '/personal/test/_layouts/15/download.aspx?UniqueId=test'
    await signedTransfer(url, {
      method: 'GET',
      headers: { Authorization: 'private', Cookie: 'private' },
    })
    const [target, init] = send.mock.calls[0]
    expect(target.href).toBe(url)
    expect(init).toMatchObject({
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    expect(new Headers(init.headers).has('authorization')).toBe(false)
    expect(new Headers(init.headers).has('cookie')).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('simulates Drive discovery, pagination, cursor polling, upload and safe scope checks', async () => {
  const folder = (id: string, parent: string) => ({
    id,
    name: id,
    version: '1',
    mimeType: 'application/vnd.google-apps.folder',
    parents: [parent],
    modifiedTime: '2026-01-01',
  })
  const home = folder('home', 'drive'),
    vault = folder('V', 'home')
  const m = { ...folder('doc', 'V'), mimeType: 'text/markdown', name: 'A.md', size: '3' }
  let exists = false,
    changed = false,
    trashed = false
  const send: Send = async (url, init) => {
    const u = new URL(url),
      p = u.pathname
    if (p.endsWith('/files') && init.method === 'GET') {
      const q = u.searchParams.get('q')!
      if (q.includes('appProperties')) return Response.json({ files: [home] })
      if (q.includes("'home'")) return Response.json({ files: [vault] })
      if (!u.searchParams.has('pageToken')) return Response.json({ files: [], nextPageToken: '2' })
      return Response.json({ files: exists ? [m] : [] })
    }
    if (p.endsWith('/files/V')) return Response.json(vault)
    if (p.endsWith('/files/doc')) {
      if (u.searchParams.has('alt')) return new Response('abc')
      if (init.method === 'PATCH') {
        trashed = true
        return Response.json({ id: 'doc', trashed })
      }
      return Response.json(m)
    }
    if (p.endsWith('startPageToken')) return Response.json({ startPageToken: 'c1' })
    if (p.endsWith('changes'))
      return Response.json({ changes: changed ? [{ fileId: 'doc' }] : [], newStartPageToken: 'c2' })
    if (p.startsWith('/upload/') && init.method === 'POST') {
      expect(JSON.parse(String(init.body)).parents).toEqual(['V'])
      expect(u.searchParams.get('uploadType')).toBe('resumable')
      return new Response('', {
        headers: { Location: 'https://www.googleapis.com/upload/drive/v3/session' },
      })
    }
    if (p.endsWith('session') && init.method === 'PUT') {
      expect(await (init.body as Blob).text()).toBe('abc')
      exists = true
      return Response.json(m)
    }
    throw Error('Unexpected Drive call ' + p)
  }
  const cloud = new GoogleAccount(send, 'me')
  expect(await cloud.roots()).toEqual([{ id: 'V', name: 'V' }])
  const p = await cloud.open('V')
  const initial = await p.list()
  expect(initial.files).toHaveLength(0)
  const f = await p.write('A.md', new Blob(['abc']), undefined, 'one')
  expect((await p.list(initial.cursor)).incremental).toBe(true)
  changed = true
  expect((await p.list(initial.cursor)).files[0].id).toBe('doc')
  expect(await (await p.read(f)).text()).toBe('abc')
  await expect(p.read({ ...f, path: 'B.md' })).rejects.toThrow()
  await p.trash(f, 'remove')
  expect(trashed).toBe(true)
})
it('ignores aggregate OneDrive folder sizes after a move and rejects invalid file sizes', async () => {
  const base = {
    id: 'child',
    name: 'Completed',
    eTag: 'version',
    lastModifiedDateTime: '2026-12-20',
    parentReference: { id: 'parent', driveId: 'owner' },
  }
  for (const size of [undefined, null, -1, Number.MAX_SAFE_INTEGER + 1, 10]) {
    const folder = new OneDriveAccount(
      async () => Response.json({ value: [{ ...base, folder: { childCount: 0 }, size }] }),
      'owner',
    )
    expect(await folder.children('parent')).toMatchObject([{ folder: true, id: 'child', size: 0 }])
    if (size !== 10) {
      const file = new OneDriveAccount(
        async () => Response.json({ value: [{ ...base, file: {}, size }] }),
        'owner',
      )
      await expect(file.children('parent')).rejects.toMatchObject({ status: 409 })
    }
  }
  const other = new OneDriveAccount(
    async () =>
      Response.json({
        value: [{ ...base, folder: {}, parentReference: { id: 'parent', driveId: 'other' } }],
      }),
    'owner',
  )
  await expect(other.children('parent')).rejects.toMatchObject({ status: 400 })
})

it('simulates Graph AppFolder, limited delta, revision-bound uploads and preauthenticated download', async () => {
  const folder = (id: string, parent: string) => ({
    id,
    name: id,
    folder: {},
    eTag: 'etag1',
    size: 0,
    parentReference: { id: parent, driveId: 'owner' },
    lastModifiedDateTime: '2026-01-01',
  })
  const home = folder('home', 'Apps'),
    vault = folder('V', 'home')
  let item = {
    id: 'file',
    name: 'A.md',
    file: {},
    eTag: 'etag1',
    size: 3,
    parentReference: { id: 'V' },
    lastModifiedDateTime: '2026-01-01',
  }
  let denied = true,
    removed = false
  const send: Send = async (url, init) => {
    const p = new URL(url).pathname
    if (p.endsWith('special/approot')) return Response.json(home)
    if (p.endsWith('items/home/children')) return Response.json({ value: [vault] })
    if (p.endsWith('items/V')) return Response.json(vault)
    if (p.endsWith('items/V/children')) return Response.json({ value: [item] })
    if (p.endsWith('items/V/delta'))
      return denied
        ? new Response('', { status: 403 })
        : Response.json({
            value: [],
            '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/drive/items/V/delta?token=x',
          })
    if (p.endsWith('/file/content') && init.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe('etag1')
      expect(await (init.body as Blob).text()).toBe('abc')
      item = { ...item, eTag: 'etag2' }
      return Response.json(item)
    }
    if (p.endsWith('/file/content'))
      return new Response(null, { status: 302, headers: { Location: 'https://down.1drv.com/file' } })
    if (p.endsWith('/file') && init.method === 'DELETE') {
      expect(new Headers(init.headers).get('if-match')).toBe('etag2')
      removed = true
      return new Response(null, { status: 204 })
    }
    if (p.endsWith('/file')) return Response.json(item)
    throw Error('Unexpected Graph call ' + p)
  }
  const transfer: Send = async (url, init) => {
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
    expect(url).toBe('https://down.1drv.com/file')
    expect(init.method).toBe('GET')
    return new Response('abc')
  }
  const account = new OneDriveAccount(send, 'owner', transfer)
  expect(await account.roots()).toEqual([{ id: 'V', name: 'V' }])
  const p = await account.open('V')
  const initial = await p.list()
  expect(initial.cursor).toBe('scan')
  denied = false
  const delta = await p.list()
  expect((await p.list(delta.cursor)).incremental).toBe(true)
  const written = await p.write('A.md', new Blob(['abc']), initial.files[0], 'one')
  expect(written.rev).toBe('etag2')
  expect(await (await p.read(written)).text()).toBe('abc')
  await p.trash(written, 'remove')
  expect(removed).toBe(true)
  await expect(signedTransfer('https://untrusted.invalid', {})).rejects.toThrow()
})
