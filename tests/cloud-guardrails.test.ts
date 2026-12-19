import { expect, it } from 'vitest'
import { authorisedFetch, checked, cloudId } from '../packages/providers/cloud.ts'
import { GoogleAccount } from '../packages/providers/google.ts'
import { OneDriveAccount } from '../packages/providers/onedrive.ts'
import { DropboxAccount } from '../packages/providers/dropbox.ts'
import { brand } from '../packages/ui/brand.ts'

it('rejects dot segments as provider IDs before URL resolution', () => {
  for (const invalid of ['.', '..', 'A/B', 'A\\B', '%2E%2E', 'a?b', 'a#b'])
    expect(() => cloudId(invalid)).toThrow()
  expect(cloudId('01AB!_c-4')).toBe('01AB!_c-4')
})

it('maps provider-specific retry, expiry, permission and quota responses without copying the body', async () => {
  for (const [status, reason, expected] of [
    [403, 'userRateLimitExceeded', 429],
    [403, 'storageQuotaExceeded', 507],
    [409, 'path_write/insufficient_space/', 507],
    [409, 'path_write/no_write_permission/', 403],
    [409, 'path/access_restricted/', 403],
    [409, 'path/not_found/', 404],
    [409, 'too_many_write_operations/', 429],
    [409, 'reset/', 410],
    [410, 'resyncChangesUploadDifferences', 410],
    [403, 'quotaLimitReached', 507],
    [503, 'temporarilyUnavailable', 503],
    [302, 'redirect', 502],
  ] as const) {
    const result = checked(
      Response.json(
        { error_summary: reason, message: 'private-provider-details' },
        { status, headers: { 'Retry-After': '12' } },
      ),
    )
    await expect(result).rejects.toMatchObject({ status: expected, retryMs: 12000 })
    await expect(result).rejects.not.toThrow('private-provider-details')
  }
})

it('retries one unauthorised response, never follows a redirect or sends browser credentials', async () => {
  const attempts: boolean[] = []
  const send = authorisedFetch(
    'google',
    async (renew) => {
      attempts.push(renew)
      return 'synthetic'
    },
    async (_url, init) => {
      expect(init?.credentials).toBe('omit')
      expect(init?.redirect).toBe('manual')
      expect(new Headers(init?.headers).has('cookie')).toBe(false)
      return new Response('expired', { status: 401 })
    },
  )
  expect(
    (await send('https://www.googleapis.com/drive/v3/about', { headers: { Cookie: 'fixture=ignore' } }))
      .status,
  ).toBe(401)
  expect(attempts).toEqual([false, true])
})

it('uses machine-readable provider codes and ignores misleading file names in messages', async () => {
  const denied = Response.json(
    {
      error: {
        message: 'Denied to rateLimitExceeded and storageQuotaExceeded',
        code: 'accessDenied',
      },
    },
    { status: 403 },
  )
  await expect(checked(denied)).rejects.toMatchObject({ status: 403 })
  const missing = Response.json(
    { error: { '.tag': 'path', path: { '.tag': 'not_found' } } },
    { status: 409 },
  )
  await expect(checked(missing)).rejects.toMatchObject({ status: 404 })
  const quota = Response.json(
    { error: { errors: [{ reason: 'storageQuotaExceeded' }] } },
    { status: 403 },
  )
  await expect(checked(quota)).rejects.toMatchObject({ status: 507 })
  const busy = Response.json(
    { error: { code: 'unknown', innerError: { code: 'tooManyRequests' } } },
    { status: 503 },
  )
  await expect(checked(busy)).rejects.toMatchObject({ status: 429 })
})

const driveFolder = (id: string, parent: string) => ({
  id,
  name: id,
  parents: [parent],
  version: '3',
  modifiedTime: '2026-01-01',
  mimeType: 'application/vnd.google-apps.folder',
})
const driveFile = { ...driveFolder('doc', 'vault'), name: 'A.md', mimeType: 'text/markdown', size: '3' }

it('tracks the Drive content revision across background metadata updates but rejects stale content, moves and replacements', async () => {
  let file = { ...driveFile, headRevisionId: 'head-A_1' }
  let mutations = 0
  const account = new GoogleAccount(async (url, init) => {
    const u = new URL(url)
    if (init.method !== 'GET') {
      mutations++
      throw Error('Unexpected write to a changed document')
    }
    if (u.pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: 'a' })
    if (u.searchParams.get('alt') === 'media') {
      file.version = '8'
      return new Response('One')
    }
    if (u.pathname.endsWith('/files/vault')) return Response.json(driveFolder('vault', 'home'))
    if (u.searchParams.get('q')?.includes('appProperties'))
      return Response.json({ files: [driveFolder('home', 'user')] })
    if (u.pathname.endsWith('/files/doc')) return Response.json(file)
    if (u.searchParams.get('q')?.includes("'vault' in parents")) {
      expect(u.searchParams.get('fields')).toContain('headRevisionId')
      return Response.json({ files: [file] })
    }
    throw Error('Unexpected Drive request')
  }, 'owner')
  const p = await account.open('vault')
  const [original] = (await p.list()).files
  file.version = '7'
  expect(await (await p.read(original)).text()).toBe('One')
  expect((await p.list()).files[0].rev).toBe(original.rev)
  const unchanged = { ...file }
  for (const difference of [
    { headRevisionId: 'head-B_2' },
    { name: 'Renamed.md' },
    { parents: ['elsewhere'] },
    { id: 'replacement' },
  ]) {
    file = { ...unchanged, ...difference }
    await expect(p.read(original)).rejects.toMatchObject({ status: 412 })
    await expect(p.write(original.path, new Blob(['Two']), original, 'example')).rejects.toMatchObject({
      status: 412,
    })
    await expect(p.trash(original, 'remove')).rejects.toMatchObject({ status: 412 })
  }
  expect(mutations).toBe(0)
})

it('keeps version checks when Drive omits a head revision and refuses malformed revision data', async () => {
  const lookup = (extra: object) =>
    new GoogleAccount(async () => Response.json({ ...driveFile, ...extra }), 'owner').get('doc')
  expect((await lookup({})).rev).toBe('3')
  expect((await lookup({ version: '4' })).rev).toBe('4')
  for (const headRevisionId of ['', 'white space', '\n', null, 12, 'a'.repeat(1025)])
    await expect(lookup({ headRevisionId })).rejects.toThrow()
})

it('never creates a replacement Google home while listing or opening a missing vault', async () => {
  let writes = 0
  const google = new GoogleAccount(async (_url, init) => {
    if (init.method !== 'GET') writes++
    return Response.json({ files: [] })
  }, 'owner')
  expect(await google.roots()).toEqual([])
  await expect(google.open('vault')).rejects.toThrow()
  expect(writes).toBe(0)
})

it('uses reported Drive totals and leaves unavailable or imprecise capacity unknown', async () => {
  const health = (storageQuota: unknown) =>
    new GoogleAccount(async () => Response.json({ storageQuota }), 'owner').health()
  expect((await health({ limit: '200', usage: '175' })).free).toBe(25)
  expect((await health({ limit: '200', usage: '215' })).free).toBe(0)
  expect((await health({ usage: '175' })).free).toBeUndefined()
  expect((await health({ limit: '9007199254740992', usage: '175' })).free).toBeUndefined()
  expect((await health(undefined)).free).toBeUndefined()
})

it('rejects empty or whitespace change cursors before contacting any upstream service', async () => {
  let calls = 0
  const send = async () => {
    calls++
    throw Error('Invalid cursor reached a provider')
  }
  const dropbox = await new DropboxAccount(
    async (url) =>
      url.endsWith('get_metadata')
        ? Response.json({ '.tag': 'folder', id: 'id:root', name: 'Trial', path_display: '/Trial' })
        : send(),
    'owner',
  ).open('id:root')
  for (const token of ['', '  ', '\n']) {
    await expect(new GoogleAccount(send, 'owner').probe('vault', token)).rejects.toMatchObject({
      status: 410,
    })
    await expect(new OneDriveAccount(send, 'owner').probe('vault', token)).rejects.toMatchObject({
      status: 410,
    })
    await expect(dropbox.list(token)).rejects.toMatchObject({ status: 410 })
  }
  expect(calls).toBe(0)
})

it('discovers existing Drive app folders by property and only creates a branded home on request', async () => {
  let home: ReturnType<typeof driveFolder> | undefined
  let vault: ReturnType<typeof driveFolder> | undefined
  const writes: string[] = []
  const account = new GoogleAccount(async (url, init) => {
    const q = new URL(url).searchParams.get('q')
    if (init.method === 'POST') {
      const data = JSON.parse(String(init.body))
      writes.push(data.name)
      if (data.appProperties) {
        expect(data.appProperties).toEqual({ folioHome: 'v1' })
        home = { ...driveFolder('home', 'user'), name: data.name }
        return Response.json(home)
      }
      expect(data.parents).toEqual(['home'])
      vault = { ...driveFolder('vault', 'home'), name: data.name }
      return Response.json(vault)
    }
    if (q?.includes("key='folioHome'")) return Response.json({ files: home ? [home] : [] })
    expect(q).toContain("'home' in parents")
    return Response.json({ files: vault ? [vault] : [] })
  }, 'owner')
  expect(await account.roots()).toEqual([])
  expect(await account.create('Trial')).toEqual({ id: 'vault', name: 'Trial' })
  if (!home) throw Error('No Drive home was created')
  home.name = 'Folio'
  expect(await account.roots()).toEqual([{ id: 'vault', name: 'Trial' }])
  expect(writes).toEqual([brand.name, 'Trial'])
})

it('refuses Drive permission loss during a scan instead of publishing an empty vault', async () => {
  let moved = false
  const google = new GoogleAccount(async (url) => {
    const u = new URL(url)
    if (u.pathname.endsWith('/files/vault'))
      return Response.json(driveFolder('vault', moved ? 'other' : 'home'))
    if (u.pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: 'a' })
    if (u.searchParams.get('q')?.includes('appProperties'))
      return Response.json({ files: [driveFolder('home', 'user')] })
    moved = true
    return Response.json({ files: [] })
  }, 'owner')
  const vault = await google.open('vault')
  await expect(vault.list()).rejects.toThrow()
})

it('rejects a folder which left the vault while a nested Drive page was loading', async () => {
  const folder = driveFolder('nested', 'vault')
  const account = new GoogleAccount(async (url) => {
    const u = new URL(url)
    const q = u.searchParams.get('q')
    if (u.pathname.endsWith('/files/vault')) return Response.json(driveFolder('vault', 'home'))
    if (u.pathname.endsWith('/files/nested')) return Response.json(folder)
    if (u.pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: 'a' })
    if (q?.includes('appProperties')) return Response.json({ files: [driveFolder('home', 'user')] })
    if (q?.includes("'vault' in parents")) return Response.json({ files: [folder] })
    if (q?.includes("'nested' in parents")) {
      folder.parents = ['other']
      return Response.json({ files: [{ ...driveFile, parents: ['nested'] }] })
    }
    throw Error('Unexpected Drive call')
  }, 'owner')
  const vault = await account.open('vault')
  await expect(vault.list()).rejects.toMatchObject({ status: 409 })
})

it('bounds change-token cycles and refuses malformed and incomplete Drive results', async () => {
  let calls = 0
  const google = new GoogleAccount(async (url) => {
    const u = new URL(url)
    if (u.pathname.endsWith('/changes')) {
      calls++
      if (calls > 3) throw Error('Too many requests')
      const token = u.searchParams.get('pageToken')
      return Response.json({ changes: [], nextPageToken: token === 'a' ? 'b' : 'a' })
    }
    const q = u.searchParams.get('q')
    if (q?.includes('incomplete')) return Response.json({ files: [], incompleteSearch: true })
    if (q?.includes('malformed')) return Response.json({ files: [], nextPageToken: 0 })
    return Response.json({ files: [{ ...driveFile, size: undefined }] })
  }, 'owner')
  await expect(google.probe('vault', 'a')).rejects.toThrow(/repeated/i)
  expect(calls).toBe(2)
  await expect(google.children('incomplete')).rejects.toThrow()
  await expect(google.children('malformed')).rejects.toThrow()
  await expect(google.children('missing')).rejects.toThrow()
})

it('does not follow a Graph cursor or next link for a different vault', async () => {
  let reachedOther = false
  const account = new OneDriveAccount(async (url) => {
    if (url.includes('/other/')) reachedOther = true
    return Response.json(
      url.includes('/other/')
        ? { value: [] }
        : {
            value: [],
            '@odata.nextLink':
              'https://graph.microsoft.com/v1.0/me/drive/items/other/children?$skiptoken=a',
          },
    )
  }, 'owner')
  await expect(
    account.probe('vault', 'https://graph.microsoft.com/v1.0/me/drive/items/other/delta?token=x'),
  ).rejects.toMatchObject({ status: 410 })
  await expect(account.children('vault')).rejects.toThrow()
  expect(reachedOther).toBe(false)
})

it('refuses a changed OneDrive account and a remote-item shortcut as the app root', async () => {
  for (const response of [
    { id: 'app', folder: {}, parentReference: { driveId: 'other' } },
    { id: 'app', folder: {}, parentReference: { driveId: 'owner' }, remoteItem: {} },
  ]) {
    const account = new OneDriveAccount(async () => Response.json(response), 'owner')
    await expect(account.home()).rejects.toThrow()
  }
})

it('accepts scoped Graph query and function token links and rejects unusable device cursors', async () => {
  const delta = 'https://graph.microsoft.com/v1.0/drives/owner/items/vault/delta'
  const start = delta + '?token=start'
  const next = delta + '(token=page2)'
  const done = delta + "(token='finished')"
  const calls: string[] = []
  const account = new OneDriveAccount(async (url) => {
    calls.push(url)
    if (url === start) return Response.json({ value: [], '@odata.nextLink': next })
    if (url === next) return Response.json({ value: [{ id: 'file' }], '@odata.deltaLink': done })
    throw Error('Invalid cursor reached provider')
  }, 'owner')
  for (const unsafe of [
    '?token=latest',
    '?token=',
    '?token=a&token=b',
    '?$expand=children',
    '(token=latest)',
    '(token=x)/children',
  ]) {
    await expect(account.probe('vault', delta + unsafe)).rejects.toMatchObject({ status: 410 })
  }
  expect(calls).toEqual([])
  await expect(account.probe('vault', start)).resolves.toEqual({ unchanged: false, cursor: done })
  expect(calls).toEqual([start, next])
})

it('refuses cycles in Graph folder pages and Dropbox cursors before returning a partial result', async () => {
  let graphCalls = 0
  const graph = new OneDriveAccount(async () => {
    if (++graphCalls > 3) throw Error('Unbounded Graph pages')
    return Response.json({
      value: [],
      '@odata.nextLink':
        'https://graph.microsoft.com/v1.0/drives/owner/items/vault/children?$skipToken=same',
    })
  }, 'owner')
  await expect(graph.children('vault')).rejects.toThrow()
  expect(graphCalls).toBe(2)
  let dropboxCalls = 0
  const db = new DropboxAccount(async () => {
    if (++dropboxCalls > 3) throw Error('Unbounded Dropbox pages')
    return Response.json({ entries: [], cursor: 'same', has_more: true })
  }, 'owner')
  await expect(db.roots()).rejects.toThrow()
  expect(dropboxCalls).toBe(2)
})

it('refuses a stale Dropbox root before writing with its former path', async () => {
  let changed = false,
    writes = 0
  const account = new DropboxAccount(async (url) => {
    if (url.endsWith('upload')) {
      writes++
      throw Error('Unexpected upload')
    }
    const name = changed ? 'Moved' : 'Trial'
    return Response.json({ '.tag': 'folder', id: 'id:root', name, path_display: '/' + name })
  }, 'owner')
  const vault = await account.open('id:root')
  changed = true
  await expect(vault.write('A.md', new Blob(), undefined, 'operation')).rejects.toThrow()
  expect(writes).toBe(0)
})

it('rechecks Dropbox after parent creation if the original root moved before upload', async () => {
  const root = { '.tag': 'folder', id: 'id:root', name: 'Trial', path_display: '/Trial' }
  let uploads = 0
  const account = new DropboxAccount(async (url, init) => {
    if (url.endsWith('get_metadata'))
      return JSON.parse(String(init.body)).path === root.id
        ? Response.json(root)
        : Response.json({ error_summary: 'path/not_found/' }, { status: 409 })
    if (url.endsWith('create_folder_v2')) {
      root.path_display = '/Moved'
      root.name = 'Moved'
      return Response.json({
        metadata: { '.tag': 'folder', id: 'id:new', name: 'Work', path_display: '/Trial/Work' },
      })
    }
    if (url.endsWith('upload')) uploads++
    throw Error('Unexpected write')
  }, 'owner')
  const vault = await account.open('id:root')
  await expect(vault.write('Work/Note.md', new Blob(['hello']), undefined, 'op')).rejects.toMatchObject(
    { status: 409 },
  )
  expect(uploads).toBe(0)
})

it('preserves a Dropbox folder quota or access error when ensuring parents', async () => {
  let lookups = 0
  const account = new DropboxAccount(async (url, init) => {
    if (url.endsWith('create_folder_v2'))
      return Response.json({ error_summary: 'path/insufficient_space/' }, { status: 409 })
    if (JSON.parse(String(init.body)).path !== 'id:root') {
      lookups++
      return Response.json({ error_summary: 'path/not_found/' }, { status: 409 })
    }
    return Response.json({ '.tag': 'folder', id: 'id:root', name: 'Trial', path_display: '/Trial' })
  }, 'owner')
  const vault = await account.open('id:root')
  await expect(vault.folder!('Research')).rejects.toMatchObject({ status: 507 })
  expect(lookups).toBe(1)
})

it('leaves an existing Dropbox directory alone, including on a read-only account', async () => {
  let writes = 0
  const account = new DropboxAccount(async (url, init) => {
    if (!url.endsWith('get_metadata')) {
      writes++
      throw Error('Unexpected write')
    }
    return Response.json(
      JSON.parse(String(init.body)).path === 'id:root'
        ? { '.tag': 'folder', id: 'id:root', name: 'Trial', path_display: '/Trial' }
        : { '.tag': 'folder', id: 'id:dir', name: 'Research', path_display: '/Trial/Research' },
    )
  }, 'owner')
  await (
    await account.open('id:root')
  ).folder!('Research')
  expect(writes).toBe(0)
})

it('uses the lower of shared Dropbox capacity and a hard member quota without mixing totals', async () => {
  const allocation = {
    '.tag': 'team',
    used: 900,
    allocated: 1000,
    user_within_team_space_allocated: 120,
    user_within_team_space_used_cached: 95,
    user_within_team_space_limit_type: { '.tag': 'stop_sync' },
  }
  const account = new DropboxAccount(
    async (url) =>
      url.endsWith('get_metadata')
        ? Response.json({ '.tag': 'folder', id: 'id:root', name: 'Trial', path_display: '/Trial' })
        : Response.json({ used: 91, allocation }),
    'owner',
  )
  const vault = await account.open('id:root')
  expect((await vault.health()).free).toBe(25)
  allocation.used = 990
  expect((await vault.health()).free).toBe(10)
  allocation.used = 900
  allocation.user_within_team_space_limit_type['.tag'] = 'alert_only'
  expect((await vault.health()).free).toBe(100)
  allocation.user_within_team_space_limit_type['.tag'] = 'stop_sync'
  allocation.user_within_team_space_allocated = 0
  expect((await vault.health()).free).toBe(100)
  allocation.used = -1
  expect((await vault.health()).free).toBeUndefined()
})

it('never accepts a Dropbox listing with unknown entry types as complete', async () => {
  const account = new DropboxAccount(async (url) => {
    if (url.endsWith('list_folder'))
      return Response.json({ entries: [{ '.tag': 'unexpected' }], cursor: 'cursor', has_more: false })
    return Response.json({ '.tag': 'folder', id: 'id:root', name: 'Trial', path_display: '/Trial' })
  }, 'owner')
  const vault = await account.open('id:root')
  await expect(vault.list()).rejects.toThrow()
})

it('refuses ambiguous Dropbox vault names across pages', async () => {
  const account = new DropboxAccount(async (url) => {
    const first = url.endsWith('list_folder')
    const name = first ? 'Jan' : 'JAN'
    return Response.json({
      entries: [{ '.tag': 'folder', id: 'id:' + name, name, path_display: '/' + name }],
      cursor: name,
      has_more: first,
    })
  }, 'owner')
  await expect(account.roots()).rejects.toMatchObject({ status: 409 })
})
