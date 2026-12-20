import { expect, it, vi } from 'vitest'
import { sha } from '../packages/core/bytes.ts'
import { readFile, checked } from '../packages/providers/cloud.ts'
import { DropboxAccount } from '../packages/providers/dropbox.ts'
import { GoogleAccount } from '../packages/providers/google.ts'
import { OneDriveAccount, quickXorHash, signedTransfer } from '../packages/providers/onedrive.ts'
import type { CloudItem } from '../packages/providers/tree.ts'
import { fileLimit } from '../packages/providers/upload.ts'

const now = '2026-01-01T00:00:00Z'
const old: CloudItem = {
  id: 'note',
  name: 'A.md',
  rev: '2',
  size: 3,
  parent: 'vault',
  folder: false,
  modified: Date.parse(now),
}
const googleFile = (size: number) => ({
  id: 'note',
  name: 'A.md',
  version: '3',
  size: String(size),
  parents: ['vault'],
  mimeType: 'text/markdown',
  modifiedTime: now,
})
const graphFile = (size: number) => ({
  id: 'note',
  name: 'A.md',
  eTag: '3',
  size,
  parentReference: { id: 'vault', driveId: 'owner' },
  file: {},
  lastModifiedDateTime: now,
})
const location = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture'
const uploadUrl = 'https://upload.1drv.com/files'
const noop = async () => {}

it('checks Graph QuickXorHash bytes across bit rotations and chunk boundaries', async () => {
  expect(await quickXorHash(new Blob())).toBe('AAAAAAAAAAAAAAAAAAAAAAAAAAA=')
  expect(await quickXorHash(new Blob(['abc']))).toBe('YRDDGAAAAAAAAAAAAwAAAAAAAAA=')
  expect(await quickXorHash(new Blob(['The quick brown fox jumps over the lazy dog']))).toBe(
    'bMSlbysmxJL6S75XwfMcQZOpcr4=',
  )
  expect(await quickXorHash(new Blob([new Uint8Array(1024 * 1024 + 1).fill(0x4b)]))).toBe(
    '/OY3v/nNb37zm9/8529t61vf+tY=',
  )
})

it('rejects a same-length Graph byte mismatch on both upload and download', async () => {
  const metadata = {
    ...graphFile(3),
    file: { hashes: { quickXorHash: 'YRDDGAAAAAAAAAAAAwAAAAAAAAA=' } },
  }
  const account = new OneDriveAccount(
    async (url) => {
      if (url.endsWith('/content')) return new Response('abd')
      if (url.endsWith('/createUploadSession')) return Response.json({ uploadUrl })
      return Response.json(metadata)
    },
    'owner',
    async () => Response.json(metadata, { status: 201 }),
  )
  const item = await account.get('note')
  await expect(account.download(item)).rejects.toMatchObject({ status: 502 })
  await expect(account.upload('vault', 'A.md', new Blob(['abd']), old, noop)).rejects.toMatchObject({
    status: 502,
  })
  await expect(account.upload('vault', 'A.md', new Blob(['abc']), old, noop)).resolves.toMatchObject({
    size: 3,
  })
})

it('cancels oversized streams and refuses truncation, partial content and a bad digest', async () => {
  let cancelled = false
  const excess = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(4))
    },
    cancel() {
      cancelled = true
    },
  })
  await expect(readFile(new Response(excess), 3)).rejects.toMatchObject({ status: 502 })
  expect(cancelled).toBe(true)
  await expect(readFile(new Response(''), fileLimit + 1)).rejects.toMatchObject({ status: 413 })
  await expect(readFile(new Response('ab'), 3)).rejects.toMatchObject({ status: 502 })
  await expect(readFile(new Response('abc', { status: 206 }), 3)).rejects.toMatchObject({ status: 502 })
  await expect(readFile(new Response('bad'), 3, await sha('abc'))).rejects.toMatchObject({
    status: 502,
  })
  expect((await readFile(new Response(''), 0, await sha(''))).size).toBe(0)
})

it('uses the longer retry hint on Dropbox throttling and bounds oversized error bodies', async () => {
  await expect(
    checked(
      Response.json({ error: { retry_after: 45 } }, { status: 429, headers: { 'retry-after': '11' } }),
    ),
  ).rejects.toMatchObject({ status: 429, retryMs: 45000 })
  let cancelled = false
  let count = 0
  const data = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (++count > 6) throw Error('unbounded read')
      controller.enqueue(new Uint8Array(4096))
    },
    cancel() {
      cancelled = true
    },
  })
  await expect(checked(new Response(data, { status: 403 }))).rejects.toMatchObject({ status: 403 })
  expect(cancelled).toBe(true)
})

it('uses an explicit empty media part when Drive creates or truncates a zero-byte note', async () => {
  for (const expected of [undefined, old]) {
    let preflight = 0
    const account = new GoogleAccount(async (url, init) => {
      expect(preflight).toBe(1)
      expect(new URL(url).searchParams.get('uploadType')).toBe('multipart')
      expect(init.method).toBe(expected ? 'PATCH' : 'POST')
      const contentType = new Headers(init.headers).get('content-type')!
      const boundary = contentType.split('boundary=')[1]
      expect(contentType).toMatch(/^multipart\/related; boundary=.+/)
      const parts = (await (init.body as Blob).text()).split('--' + boundary)
      expect(JSON.parse(parts[1].split('\r\n\r\n')[1])).toEqual(
        expected ? { name: 'A.md' } : { name: 'A.md', parents: ['vault'], mimeType: 'text/markdown' },
      )
      expect(parts[2]).toBe('\r\nContent-Type: text/markdown\r\n\r\n\r\n')
      return Response.json(googleFile(0))
    }, 'owner')
    const file = await account.upload('vault', 'A.md', new Blob(), expected, async () => {
      preflight++
    })
    expect(file.size).toBe(0)
  }
})

it('resumes Drive from the confirmed offset after a lost reply and a partial acknowledgement', async () => {
  const chunk = 8 * 1024 * 1024,
    total = chunk + 123
  const note = new Blob([new Uint8Array(chunk).fill(37), new Uint8Array(123).fill(88)])
  const pieces: Blob[] = []
  let sent = 0,
    reviewed = 0
  const account = new GoogleAccount(async (url, init) => {
    if (init.method === 'PATCH') return new Response(null, { headers: { location } })
    expect(url).toBe(location)
    const range = new Headers(init.headers).get('Content-Range')
    const bytes = init.body as Blob
    sent++
    if (sent === 1) {
      expect(range).toBe('bytes 0-' + (chunk - 1) + '/' + total)
      pieces.push(bytes.slice(0, chunk / 2))
      throw new TypeError('lost reply')
    }
    if (sent === 2) {
      expect(range).toBe('bytes */' + total)
      expect(bytes.size).toBe(0)
      return new Response(null, { status: 308, headers: { Range: 'bytes=0-' + (chunk / 2 - 1) } })
    }
    expect(range).toBe('bytes ' + chunk / 2 + '-' + (total - 1) + '/' + total)
    pieces.push(bytes)
    return Response.json(googleFile(total))
  }, 'owner')
  expect(
    (
      await account.upload('vault', 'A.md', note, old, async () => {
        reviewed++
      })
    ).size,
  ).toBe(total)
  expect(sent).toBe(3)
  expect(reviewed).toBe(1)
  expect(await sha(new Blob(pieces))).toBe(await sha(note))
})

it('does not replay a committed Drive upload or retry writes on throttling', async () => {
  for (const rateLimited of [false, true]) {
    let writes = 0
    const account = new GoogleAccount(async (_url, init) => {
      if (init.method === 'POST') return new Response(null, { headers: { location } })
      if ((init.body as Blob).size) {
        writes++
        if (rateLimited) return new Response('', { status: 429, headers: { 'retry-after': '30' } })
        throw new TypeError('lost confirmation')
      }
      return Response.json(googleFile(3))
    }, 'owner')
    const upload = account.upload('vault', 'A.md', new Blob(['abc']), undefined, noop)
    if (rateLimited) await expect(upload).rejects.toMatchObject({ status: 429, retryMs: 30000 })
    else expect((await upload).rev).toBe('3')
    expect(writes).toBe(1)
  }
})

it('refuses Drive sessions on external hosts and ranges beyond submitted bytes', async () => {
  for (const target of [location, 'https://example.invalid/upload/drive/v3/files']) {
    let sends = 0
    const account = new GoogleAccount(async (_url, init) => {
      if (init.method === 'POST') return new Response(null, { headers: { location: target } })
      sends++
      return new Response(null, { status: 308, headers: { range: 'bytes=0-99999999' } })
    }, 'owner')
    await expect(account.upload('vault', 'A.md', new Blob(['abc']), undefined, noop)).rejects.toThrow()
    expect(sends).toBe(target === location ? 1 : 0)
  }
})

it('rechecks and conditionally uploads empty files and small notes directly to Graph', async () => {
  for (const expected of [undefined, old]) {
    for (const data of [
      new Blob(),
      new Blob(['Résumé 旅\r\n']),
      new Blob([new Uint8Array(10 * 1024 * 1024)]),
    ]) {
      let allowed = false
      const account = new OneDriveAccount(async (url, init) => {
        const headers = new Headers(init.headers)
        expect(allowed).toBe(true)
        expect(init.method).toBe('PUT')
        expect(
          new URL(url).pathname.endsWith(
            expected ? '/items/note/content' : '/items/vault:/A.md:/content',
          ),
        ).toBe(true)
        expect(headers.get(expected ? 'If-Match' : 'If-None-Match')).toBe(expected ? '2' : '*')
        expect(new URL(url).searchParams.get('@microsoft.graph.conflictBehavior')).toBe(
          expected ? 'replace' : 'fail',
        )
        expect(init.body).toBe(data)
        return Response.json(graphFile(data.size))
      }, 'owner')
      expect(
        (
          await account.upload('vault', 'A.md', data, expected, async () => {
            allowed = true
          })
        ).size,
      ).toBe(data.size)
    }
  }
})

it('does not retry a direct Graph write or upload after a failed final check', async () => {
  let calls = 0
  const graph = new OneDriveAccount(async () => {
    calls++
    return new Response('', { status: 412 })
  }, 'owner')
  await expect(
    graph.upload('vault', 'A.md', new Blob(['blocked']), old, async () => {
      throw Error('moved')
    }),
  ).rejects.toThrow('moved')
  expect(calls).toBe(0)
  await expect(graph.upload('vault', 'A.md', new Blob(['stale']), old, noop)).rejects.toMatchObject({
    status: 412,
  })
  expect(calls).toBe(1)
})

it('uses a guarded single PUT when a personal app folder rejects session creation', async () => {
  const data = new Blob([new Uint8Array(10 * 1024 * 1024 + 1)])
  for (const previous of [undefined, old]) {
    const actions: string[] = []
    const graph = new OneDriveAccount(async (url, init) => {
      actions.push(init.method!)
      if (init.method === 'POST') {
        expect(url.endsWith('/createUploadSession')).toBe(true)
        return new Response('', { status: 400 })
      }
      expect(init.body).toBe(data)
      expect(new URL(url).searchParams.get('@microsoft.graph.conflictBehavior')).toBe(
        previous ? 'replace' : 'fail',
      )
      expect(new Headers(init.headers).get(previous ? 'If-Match' : 'If-None-Match')).toBe(
        previous ? old.rev : '*',
      )
      return Response.json(graphFile(data.size))
    }, 'owner')
    expect(
      (
        await graph.upload('vault', 'A.md', data, previous, async () => {
          actions.push('recheck')
        })
      ).size,
    ).toBe(data.size)
    expect(actions).toEqual(['POST', 'recheck', 'PUT'])
    actions.length = 0
    await expect(
      graph.upload('vault', 'A.md', data, previous, async () => {
        throw Error('changed')
      }),
    ).rejects.toThrow('changed')
    expect(actions).toEqual(['POST'])
  }
})

it('never falls back after a Graph fragment, a denied or uncertain session, or throttling', async () => {
  const data = new Blob([new Uint8Array(10 * 1024 * 1024 + 1)])
  for (const status of [200, 403, 409, 412, 429, 500, 0, 400]) {
    const send = vi.fn(async () => {
      if (!status) throw new TypeError('connection closed')
      if (status === 200) return Response.json({ uploadUrl })
      if (status === 400) return Response.json({ error: { code: 'tooManyRequests' } }, { status })
      return new Response('', { status })
    })
    const transfer = vi.fn(async () => new Response('', { status: 400 }))
    const graph = new OneDriveAccount(send, 'owner', transfer)
    await expect(graph.upload('vault', 'A.md', data, old, noop)).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
    expect(transfer).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
  }
})

it('checks Graph session status after a lost first reply, then sends only the last range', async () => {
  const chunk = 32 * 320 * 1024,
    total = chunk + 1
  const sent: string[] = []
  const account = new OneDriveAccount(
    async (url, init) => {
      expect(url.endsWith('/items/note/createUploadSession')).toBe(true)
      expect(new Headers(init.headers).get('If-Match')).toBe(old.rev)
      expect(JSON.parse(String(init.body))).toEqual({
        item: { '@microsoft.graph.conflictBehavior': 'replace' },
      })
      return Response.json({ uploadUrl })
    },
    'owner',
    async (_url, init) => {
      const headers = new Headers(init.headers)
      expect(headers.has('Authorization')).toBe(false)
      sent.push(headers.get('Content-Range') ?? init.method!)
      if (init.method === 'GET') return Response.json({ nextExpectedRanges: [chunk + '-'] })
      if (sent.length === 1) throw new TypeError('lost first reply')
      expect((init.body as Blob).size).toBe(1)
      return Response.json(graphFile(total), { status: 201 })
    },
  )
  await account.upload('vault', 'A.md', new Blob([new Uint8Array(total)]), old, noop)
  expect(sent).toEqual([
    'bytes 0-' + (chunk - 1) + '/' + total,
    'GET',
    'bytes ' + chunk + '-' + chunk + '/' + total,
  ])
})

it('stops Graph before the final fragment when the original file moved during upload', async () => {
  const chunk = 32 * 320 * 1024
  const item = graphFile(3)
  let fragments = 0
  const account = new OneDriveAccount(
    async (url) => {
      const path = new URL(url).pathname
      if (path.endsWith('/approot'))
        return Response.json({ id: 'app', folder: {}, parentReference: { driveId: 'owner' } })
      if (path.endsWith('/items/vault'))
        return Response.json({
          id: 'vault',
          name: 'Trial',
          eTag: '2',
          folder: {},
          size: 0,
          lastModifiedDateTime: now,
          parentReference: { id: 'app' },
        })
      if (path.endsWith('/children')) return Response.json({ value: [item] })
      if (path.endsWith('/items/note')) return Response.json(item)
      if (path.endsWith('/createUploadSession')) return Response.json({ uploadUrl })
      throw Error('Unexpected request')
    },
    'owner',
    async () => {
      fragments++
      item.parentReference.id = 'other'
      return Response.json({ nextExpectedRanges: [chunk + '-'] }, { status: 202 })
    },
  )
  const vault = await account.open('vault')
  await expect(
    vault.write(
      'A.md',
      new Blob([new Uint8Array(chunk + 1)]),
      { id: 'note', path: 'A.md', rev: '3', modified: 0, size: 3 },
      'op',
    ),
  ).rejects.toMatchObject({ status: 412 })
  expect(fragments).toBe(1)
})

it('never attaches Graph credentials to a temporary upload host and refuses further redirects', async () => {
  let calls = 0
  vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
    calls++
    const headers = new Headers(init.headers)
    expect(headers.has('authorization')).toBe(false)
    expect(headers.has('cookie')).toBe(false)
    expect(init.credentials).toBe('omit')
    expect(init.redirect).toBe('error')
    return new Response(null, { status: 200 })
  })
  try {
    await signedTransfer(uploadUrl, { headers: { Authorization: 'synthetic', Cookie: 'fixture=1' } })
    for (const invalid of [
      'http://a.1drv.com/upload',
      'https://a.1drv.com.invalid/upload',
      'https://a.1drv.com:8443/upload',
    ])
      await expect(signedTransfer(invalid, {})).rejects.toThrow()
    expect(calls).toBe(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('rechecks a Dropbox deletion against an active listing and preserves the restored file', async () => {
  const listRequests: boolean[] = []
  const account = new DropboxAccount(async (url, init) => {
    const root = { '.tag': 'folder', name: 'Vault', path_display: '/Vault', id: 'id:root' }
    const file = {
      '.tag': 'file',
      name: 'A.md',
      path_display: '/Vault/A.md',
      id: 'id:note',
      size: 4,
      server_modified: now,
      rev: '3',
    }
    if (url.endsWith('get_metadata')) return Response.json(root)
    if (url.endsWith('continue'))
      return Response.json({
        entries: [{ '.tag': 'deleted', path_display: '/Vault/A.md' }],
        cursor: 'next',
        has_more: false,
      })
    const { include_deleted } = JSON.parse(String(init.body))
    listRequests.push(include_deleted)
    return Response.json({
      entries: [file],
      cursor: include_deleted ? 'first' : 'active',
      has_more: false,
    })
  }, 'owner')
  const vault = await account.open('id:root')
  const first = await vault.list()
  const changed = await vault.list(first.cursor)
  expect(listRequests).toEqual([true, false])
  expect(changed.cursor).toBe('next')
  expect(changed.incremental).toBe(false)
  expect(changed.removed).toEqual([])
  expect(changed.files.map((f) => f.id)).toEqual(['id:note'])
})

it('stops Dropbox sync on partial folder visibility or an expired cursor', async () => {
  const account = new DropboxAccount(async (url) => {
    if (url.endsWith('get_metadata'))
      return Response.json({ '.tag': 'folder', name: 'Vault', path_display: '/Vault', id: 'id:root' })
    if (url.endsWith('continue')) return Response.json({ error: { '.tag': 'reset' } }, { status: 409 })
    return Response.json({
      entries: [
        {
          '.tag': 'folder',
          id: 'id:part',
          name: 'Partial',
          path_display: '/Vault/Partial',
          sharing_info: { traverse_only: true },
        },
      ],
      cursor: 'first',
      has_more: false,
    })
  }, 'owner')
  const vault = await account.open('id:root')
  await expect(vault.list()).rejects.toMatchObject({ status: 403 })
  await expect(vault.list('old')).rejects.toMatchObject({ status: 410 })
})
