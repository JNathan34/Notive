import { it, expect } from 'vitest'
import { DropboxAccount, dropboxHash } from '../packages/providers/dropbox.ts'
import { checked, authorisedFetch } from '../packages/providers/cloud.ts'
import { RequestError } from '../packages/providers/http.ts'

it('verifies empty and non-empty Dropbox block hashes', async () => {
  expect(await dropboxHash(new Blob())).toBe(
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  )
  expect(await dropboxHash(new Blob(['abc']))).toBe(
    '4f8b42c22dd3729b519ba6f68d2da7cc5b2d606d05daed5ad5128cc03e6c6358',
  )
})
it('ignores an exact recursive root entry but rejects substitutes, duplicates and partial access', async () => {
  const root = { '.tag': 'folder', path_display: '/Trial', name: 'Trial', id: 'id:root' }
  const child = { '.tag': 'folder', path_display: '/Trial/A', name: 'A', id: 'id:child' }
  let entries: unknown[] = [root]
  let current = root
  const account = new DropboxAccount(async (url) => {
    if (url.endsWith('get_metadata')) return Response.json(current)
    if (url.endsWith('list_folder') || url.endsWith('/continue'))
      return Response.json({ entries, cursor: 'next', has_more: false })
    throw Error('Unexpected call')
  }, 'owner')
  const p = await account.open(root.id)
  await expect(p.list()).resolves.toMatchObject({ files: [], folders: [], complete: true })
  entries = [child, root]
  await expect(p.list()).resolves.toMatchObject({ folders: ['A'] })
  await expect(p.list('old')).resolves.toMatchObject({ folders: ['A'], incremental: false })
  for (const entry of [
    { ...root, name: 'Other' },
    { ...root, id: 'id:substitute' },
    { ...root, path_display: '/trial' },
    { ...child, id: root.id },
    { ...root, '.tag': 'file' },
    { ...root, path_display: undefined },
    { ...root, sharing_info: { no_access: true } },
    { ...child, path_display: '/TrialCopy/A' },
  ]) {
    entries = [entry]
    await expect(p.list()).rejects.toBeInstanceOf(RequestError)
  }
  entries = [root, root]
  await expect(p.list()).rejects.toMatchObject({ status: 409 })
  entries = [root]
  current = { ...root, name: 'Moved', path_display: '/Moved' }
  await expect(p.list()).rejects.toMatchObject({ status: 409 })
})

it('exercises scoped Dropbox requests with a simulated HTTP service', async () => {
  const requests: { url: string; args: Record<string, unknown> }[] = []
  const root = { '.tag': 'folder', path_display: '/Folio', name: 'Folio', id: 'id:root' }
  const hash = await dropboxHash(new Blob(['abc']))
  let m = {
    '.tag': 'file',
    id: 'id:one',
    name: 'n.md',
    path_display: '/Folio/n.md',
    size: 3,
    server_modified: '2026-01-01T00:00:00Z',
    rev: '1',
    content_hash: hash,
  }
  let corrupt = false
  const account = new DropboxAccount(async (url, init) => {
    const headers = new Headers(init.headers)
    const args = JSON.parse(headers.get('Dropbox-API-Arg') ?? String(init.body)) ?? {}
    requests.push({ url, args })
    if (url.endsWith('get_metadata')) return Response.json(args.path === 'id:root' ? root : m)
    if (url.endsWith('list_folder'))
      return Response.json({ entries: args.path === '' ? [root] : [m], cursor: 'one', has_more: true })
    if (url.endsWith('list_folder/continue'))
      return Response.json({ entries: [], cursor: 'two', has_more: false })
    if (url.endsWith('upload')) {
      expect(args.mode).toEqual({ '.tag': 'update', update: '1' })
      expect(args.strict_conflict).toBe(true)
      expect(args.content_hash).toBe(hash)
      m = { ...m, rev: '2' }
      return Response.json(m)
    }
    if (url.endsWith('download'))
      return new Response(corrupt ? 'bad' : 'abc', {
        headers: { 'Dropbox-API-Result': JSON.stringify(m) },
      })
    if (url.endsWith('move_v2')) {
      m = { ...m, path_display: args.to_path, name: args.to_path.split('/').at(-1) }
      return Response.json({ metadata: m })
    }
    if (url.endsWith('delete_v2')) {
      expect(args.parent_rev).toBe('2')
      return Response.json({ metadata: m })
    }
    if (url.endsWith('get_space_usage'))
      return Response.json({ used: 10, allocation: { allocated: 100 } })
    throw Error('Unexpected test request ' + url)
  }, 'owner')
  expect(await account.roots()).toEqual([{ id: 'id:root', name: 'Folio' }])
  const vault = await account.open('id:root')
  expect((await vault.health()).free).toBe(90)
  const initial = await vault.list()
  expect(initial.files[0].path).toBe('n.md')
  expect(initial.cursor).toBe('two')
  expect((await vault.list(initial.cursor)).incremental).toBe(true)
  const put = await vault.write('n.md', new Blob(['abc']), initial.files[0], 'op1')
  expect(put.rev).toBe('2')
  await expect(vault.write('n.md', new Blob(['bad']), initial.files[0], 'op2')).rejects.toThrow()
  expect(await (await vault.read(put)).text()).toBe('abc')
  corrupt = true
  await expect(vault.read(put)).rejects.toThrow()
  const moved = await vault.move(put, 'next.md', 'op3')
  expect(moved.path).toBe('next.md')
  await vault.trash(moved, 'op4')
  expect(requests.every((r) => new URL(r.url).hostname.endsWith('.dropboxapi.com'))).toBe(true)
})
it('prevents forwarding tokens to arbitrary provider URLs and handles retry delays', async () => {
  let called = false
  const send = authorisedFetch('dropbox', async () => {
    called = true
    return 'test'
  })
  await expect(send('https://untrusted.invalid', { method: 'POST' })).rejects.toThrow()
  expect(called).toBe(false)
  const e = await checked(new Response('', { status: 429, headers: { 'Retry-After': '30' } })).catch(
    (e) => e,
  )
  expect(e instanceof RequestError).toBe(true)
  expect(e.retryMs).toBe(30000)
  await expect(checked(new Response('insufficient_space', { status: 409 }))).rejects.toThrow()
})
