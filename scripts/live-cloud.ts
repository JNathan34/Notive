import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { chromium, type BrowserContext } from '@playwright/test'
import { z } from 'zod'
import { safeOrigin } from '../packages/security/paths.ts'
import { id, sha } from '../packages/core/bytes.ts'
import {
  HttpProvider,
  cloudCapabilities,
  validateListing,
  verifiedRead,
  type Provider,
} from '../packages/providers/index.ts'
import { accountTransport, json, RequestError, type Transport } from '../packages/providers/http.ts'
import { chunkBytes, threshold } from '../packages/providers/upload.ts'
import { checkStorage } from '../packages/testing/storage-check.ts'
import { brand } from '../packages/ui/brand.ts'

const services = ['dropbox', 'google', 'onedrive'] as const
type Vault = { id: string; name: string }

function check(ok: boolean, label: string) {
  if (!ok) throw Error('Check failed at ' + label)
}

export function callbackAddresses(value: string) {
  const origin = safeOrigin(value)
  if (!origin.startsWith('https://') || (origin !== value && origin + '/' !== value))
    throw Error('Use the exact HTTPS origin without a path.')
  return services.map((kind) => origin + '/api/v1/cloud/' + kind + '/callback')
}

async function full(p: Provider, account: string) {
  check((await p.health()).account === account, 'Account binding')
  const listing = await p.list()
  validateListing(listing)
  check(!listing.incremental, 'Full listing')
  return listing
}

const recovery = 'Recovery.md'
const renamed = 'Observed rename.md'
const resumed = 'Attachments/resumed.bin'
const peer = 'Two clients.md'
const sourcePaths = new Set(['Completed/Checks.md', 'Attachments/check.bin', recovery, resumed, peer])
const sourceFolders = new Set(['Research', 'Completed', 'Attachments'])

export async function checkRecovery(p: Provider, account: string) {
  const initial = await full(p, account)
  check(
    !initial.files.some((f) => f.path === recovery) && p.capabilities.recoverable,
    'New recovery path',
  )
  const original = new Blob(['\ufeff---\r\nunknown: { kept: true }\r\n---\r\n# Recovery 旅\r\n'])
  const created = await p.write(recovery, original, undefined, id())
  const backup = await verifiedRead(p, created)
  check(
    created.path === recovery && backup.hash === (await sha(original)),
    'Verified independent recovery bytes',
  )
  await p.trash(created, id())
  const after = await full(p, account)
  check(!after.files.some((f) => f.id === created.id || f.path === recovery), 'Test note in trash')
  const restored = await p.write(recovery, backup.blob, undefined, id())
  check(
    (await verifiedRead(p, restored)).hash === backup.hash && restored.path === recovery,
    'Recreated note bytes',
  )
}

// The operator performs the only rename in the provider's own interface.
export async function checkExternalRename(p: Provider, account: string, rename: () => Promise<void>) {
  const before = await full(p, account)
  const original = before.files.find((f) => f.path === recovery)
  if (!original || before.files.some((f) => f.path === renamed))
    throw Error('Check failed at External rename source')
  const { hash } = await verifiedRead(p, original)
  await rename()
  const after = await full(p, account)
  const moved = after.files.find((f) => f.path === renamed)
  if (!moved || moved.id !== original.id || after.files.some((f) => f.path === recovery))
    throw Error('Check failed at Provider-side rename identity')
  const delta = await p.list(before.cursor)
  validateListing(delta)
  check(
    delta.files.some((f) => f.id === original.id && f.path === renamed),
    'Provider-side rename since checkpoint',
  )
  check((await verifiedRead(p, moved)).hash === hash, 'Provider-side rename preserved bytes')
}

async function ensureIsolated(origin: string, provider: string, account: string, transport: Transport) {
  const info = await json<{ vaults: Vault[]; providers: { provider: string; account: string }[] }>(
    origin,
    '/auth/account',
    undefined,
    transport,
  )
  check(
    info.vaults.length === 0 &&
      info.providers.length === 1 &&
      info.providers[0].provider === provider &&
      info.providers[0].account === account,
    'Isolated test user with no server vaults',
  )
}

export async function checkDisconnect(
  client: HttpProvider,
  transport: Transport,
  created: readonly Vault[],
  confirm: () => Promise<boolean>,
) {
  const { provider, origin, account, root } = client.connection
  check(
    provider !== 'server' && provider !== 'directory' && created.some((v) => v.id === root),
    'Disposable cloud connection',
  )
  const prefix = '/cloud/' + provider
  check(await confirm(), 'Test disconnect declined')
  await ensureIsolated(origin, provider, account, transport)
  const { vaults } = await json<{ vaults: Vault[] }>(origin, prefix + '/vaults', undefined, transport)
  check(
    vaults.length === created.length &&
      created.every((v) => vaults.some((t) => t.id === v.id && t.name === v.name)),
    'Only vaults created in this test run',
  )
  check((await client.health()).account === account, 'Test connection before disconnect')
  const result = await json<{ ok: boolean }>(origin, prefix + '/disconnect', {}, transport)
  check(result.ok === true, 'Broker confirmed disconnection')
  try {
    await client.health()
  } catch (e) {
    if (e instanceof RequestError && e.status === 401) return
    throw e
  }
  throw Error('Check failed at Previous connection still active')
}

export async function checkResume(start: Provider, restart: Provider, account: string) {
  const initial = await full(start, account)
  check(!initial.files.some((f) => f.path === resumed), 'New transfer path')
  const operation = id(),
    controller = new AbortController()
  const data = new Blob([new Uint8Array(threshold).fill(37), 'interrupted'])
  let stopped = false
  try {
    await start.write(resumed, data, undefined, operation, {
      signal: controller.signal,
      progress(done) {
        if (done === chunkBytes) controller.abort()
      },
    })
  } catch (error) {
    if (!controller.signal.aborted || !(error instanceof DOMException && error.name === 'AbortError'))
      throw error
    stopped = true
  }
  check(stopped, 'Interruption after one accepted part')
  const interim = await full(restart, account)
  check(!interim.files.some((f) => f.path === resumed), 'No partial file published')
  const progress: number[] = []
  const result = await restart.write(resumed, data, undefined, operation, {
    progress: (done) => progress.push(done),
  })
  check(progress[0] === chunkBytes && progress.at(-1) === data.size, 'Resume from acknowledged bytes')
  check((await verifiedRead(restart, result)).hash === (await sha(data)), 'Resumed attachment bytes')
}

export async function checkPeers(first: Provider, second: Provider, account: string) {
  const initial = await full(first, account)
  check(!initial.files.some((f) => f.path === peer), 'New concurrent edit path')
  check((await second.health()).account === account, 'Second account binding')
  const original = new Blob(['# Shared\r\nDraft'])
  const a = await first.write(peer, original, undefined, id())
  const b = (await full(second, account)).files.find((f) => f.path === peer)
  if (!b) throw Error('Check failed at Independent vault reopen')
  check(
    a.id === b.id && a.rev === b.rev && (await verifiedRead(second, b)).hash === (await sha(original)),
    'Second client snapshot',
  )
  const left = new Blob([original, ' A'])
  const right = new Blob([original, ' B'])
  const current = await first.write(peer, left, a, id())
  let denied = false
  try {
    await second.write(peer, right, b, id())
  } catch (error) {
    if (!(error instanceof RequestError && [409, 412].includes(error.status))) throw error
    denied = true
  }
  check(
    denied && (await verifiedRead(second, current)).hash === (await sha(left)),
    'Overlapping stale edit refused',
  )
  const combined = new Blob([left, '\r\n', right])
  const result = await second.write(peer, combined, current, id())
  check((await verifiedRead(first, result)).hash === (await sha(combined)), 'Both test edits retained')
}

// Deliberately narrower than user migration. Copy only the known synthetic
// entries created in this run. Leave activation to an explicit app review.
export async function checkFreshCopy(source: Provider, destination: Provider, account: string) {
  const before = await full(source, account)
  const target = await full(destination, account)
  check(target.files.length === 0 && !target.folders?.length, 'Empty new comparison folder')
  check(
    before.files.length === sourcePaths.size &&
      before.files.every((f) => sourcePaths.has(f.path)) &&
      (before.folders ?? []).every((p) => sourceFolders.has(p)),
    'Synthetic files only',
  )
  const hashes = new Map<string, string>()
  for (const path of before.folders ?? []) await destination.folder?.(path)
  for (const f of before.files) {
    const file = await verifiedRead(source, f)
    const copy = await destination.write(f.path, file.blob, undefined, id())
    check(
      copy.path === f.path && (await verifiedRead(destination, copy)).hash === file.hash,
      'Byte-for-byte copy',
    )
    hashes.set(f.path, file.hash)
  }
  const after = await full(source, account),
    comparison = await full(destination, account)
  const sameFolders = (list: typeof before) =>
    JSON.stringify([...(list.folders ?? [])].sort()) ===
    JSON.stringify([...(before.folders ?? [])].sort())
  check(
    after.files.length === before.files.length &&
      sameFolders(after) &&
      before.files.every((f) =>
        after.files.some((x) => x.id === f.id && x.rev === f.rev && x.path === f.path),
      ),
    'Original folder untouched',
  )
  check(comparison.files.length === hashes.size && sameFolders(comparison), 'Complete copied folder')
  for (const f of comparison.files)
    check((await verifiedRead(destination, f)).hash === hashes.get(f.path), 'Independent re-download')
}

// Keep session cookies inside Playwright. Never print credentials, account IDs
// or callback URLs. No saved profile, tracing or screenshot capture.
function session(context: BrowserContext, origin: string): Transport {
  return async (url, init) => {
    if (new URL(url).origin !== origin) throw Error('Unexpected destination.')
    init.signal?.throwIfAborted()
    const headers = Object.fromEntries(new Headers(init.headers).entries())
    const data =
      init.body != null ? Buffer.from(await new Response(init.body).arrayBuffer()) : undefined
    const res = await context.request.fetch(url, {
      method: init.method,
      headers: { ...headers, origin },
      data,
      maxRedirects: 0,
      timeout: 130000,
    })
    try {
      const status = res.status()
      const body = status === 204 ? null : new Uint8Array(await res.body())
      return new Response(body, { status, headers: res.headers() })
    } finally {
      await res.dispose()
    }
  }
}

async function run() {
  const flags = parseArgs({
    options: {
      origin: { type: 'string' },
      provider: { type: 'string' },
      large: { type: 'boolean' },
      extended: { type: 'boolean' },
      'observe-rename': { type: 'boolean' },
      'disconnect-test-account': { type: 'boolean' },
      'show-redirects': { type: 'boolean' },
      'account-type': { type: 'string' },
      channel: { type: 'string' },
      'create-test-vault': { type: 'boolean' },
    },
  }).values
  const callbacks = callbackAddresses(flags.origin ?? '')
  if (flags['show-redirects']) {
    console.log(callbacks.join('\n'))
    return
  }
  if (!flags['create-test-vault'] || !flags.origin || !process.stdin.isTTY)
    throw Error('Interactive consent and an explicit test origin are required.')
  const origin = safeOrigin(flags.origin)
  const provider = z.enum(services).parse(flags.provider)
  const accountType =
    provider === 'onedrive'
      ? z.enum(['personal', 'work-school']).parse(flags['account-type'])
      : undefined
  const channel = z.enum(['chrome', 'msedge']).optional().parse(flags.channel)
  const large = !!(flags.large || flags.extended)
  const browser = await chromium.launch({ headless: false, channel })
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const path = '/cloud/' + provider
    const signIn = async (second = false) => {
      const context = await browser.newContext({ serviceWorkers: 'block' })
      const page = await context.newPage()
      await page.goto(origin, { waitUntil: 'domcontentloaded' })
      const instruction = second ? 'REOPEN TEST VAULT' : 'CREATE TEST VAULT'
      console.log(
        second
          ? 'Sign in again with the SAME isolated account in the new window. Stop at the vault chooser.'
          : 'Connect the provider and stop at the vault chooser.',
      )
      if ((await prompt.question('Type ' + instruction + ' to continue. ')) !== instruction)
        throw Error('Consent declined')
      if (new URL(page.url()).origin !== origin) throw Error('Unexpected browser origin.')
      const transport = session(context, origin)
      const info = await json<{ account?: string; link?: string }>(
        origin,
        path + '/authorize',
        { returnOrigin: origin },
        transport,
      )
      if (!info.account || !info.link) throw Error('Complete sign-in before starting a test.')
      const account = info.account
      const bound = accountTransport(provider, account, transport, info.link)
      const open = (vault: Vault) =>
        new HttpProvider(
          { provider, origin, root: vault.id, account, linkId: info.link },
          cloudCapabilities[provider],
          transport,
        )
      const list = async () =>
        (await json<{ vaults: Vault[] }>(origin, path + '/vaults', undefined, bound)).vaults
      return { open, list, account, transport: bound }
    }
    console.log(
      'Use an empty test account on ' +
        origin +
        ' for ' +
        provider +
        '. Never use an account containing personal or production files.',
    )
    console.log(
      'This creates a new vault with synthetic notes and ' +
        (large ? 'about 16 MiB' : '4 KiB') +
        ' of binary data. It trashes a blank file and restores its own recovery note from verified bytes. All test folders remain for review.',
    )
    if (flags.extended)
      console.log(
        'Extended checks open a second session and create a second verified copy, about 32 MiB total.',
      )
    const first = await signIn()
    if (flags['disconnect-test-account'])
      await ensureIsolated(origin, provider, first.account, first.transport)
    const created: Vault[] = []
    const create = async (purpose: string) => {
      const name = brand.name + ' ' + purpose + ' ' + id()
      const previous = await first.list()
      if (flags['disconnect-test-account'])
        check(
          previous.length === created.length,
          'Disconnect mode requires an initially empty test account',
        )
      const vault = await json<Vault>(origin, path + '/vaults', { name }, first.transport)
      check(
        vault.name === name && !!vault.id && previous.every((v) => v.id !== vault.id),
        'New test folder identity',
      )
      console.log('Inspect this test folder after the run · ' + name)
      check(
        (await first.list()).some((v) => v.id === vault.id && v.name === name),
        'Discover new vault',
      )
      created.push(vault)
      return vault
    }
    const vault = await create('verification'),
      client = first.open(vault)
    const { passed, cursorObserved } = await checkStorage(client, first.account, large)
    await checkRecovery(client, first.account)
    passed.push('Fresh recovery note restored from verified bytes')
    if (large) {
      await checkResume(client, first.open(vault), first.account)
      passed.push('Broker interruption after one part and verified resume')
    }
    if (flags.extended) {
      const second = await signIn(true)
      check(second.account === first.account, 'Original account reopened')
      check(
        (await second.list()).some((v) => v.id === vault.id && v.name === vault.name),
        'Independent vault discovery',
      )
      await checkPeers(client, second.open(vault), first.account)
      passed.push('Independent sessions rejected a stale write and retained both test edits')
      const copy = await create('comparison')
      await checkFreshCopy(client, second.open(copy), first.account)
      passed.push('Fresh destination copied, re-downloaded and compared without changing source')
    }
    if (flags['observe-rename']) {
      await checkExternalRename(client, first.account, async () => {
        console.log('In the provider website open the new folder ' + vault.name + '.')
        console.log('Rename ' + recovery + ' to ' + renamed + '. Keep the contents unchanged.')
        check(
          (await prompt.question('After the change is visible, type CHECK RENAME. ')) ===
            'CHECK RENAME',
          'External rename confirmation',
        )
      })
      passed.push('Provider-side rename observed with unchanged identity and bytes')
    }
    if (flags['disconnect-test-account']) {
      await checkDisconnect(client, first.transport, created, async () => {
        console.log(
          'This unlinks the disposable test account from the server and stops matching backup jobs. Test files remain at the provider.',
        )
        return (
          (await prompt.question('Type DISCONNECT TEST ACCOUNT to unlink this test connection. ')) ===
          'DISCONNECT TEST ACCOUNT'
        )
      })
      passed.push('Server unlinked the test account and denied access through the previous connection')
    }
    console.log(
      JSON.stringify(
        { date: new Date().toISOString(), provider, accountType, cursorObserved, passed },
        null,
        2,
      ),
    )
  } finally {
    prompt.close()
    await browser.close()
  }
}
if (import.meta.main)
  run().catch((error) => {
    process.exitCode = 1
    // Unexpected third-party errors can contain signed URLs. Only display
    // known static check labels and the HTTP status outside a debugger.
    const label =
      error instanceof RequestError
        ? 'HTTP ' + error.status
        : error instanceof Error && error.message.startsWith('Check failed at ')
          ? error.message
          : 'Check HTTPS origin, registration, browser, session and flags. Use --provider dropbox|google|onedrive --create-test-vault and for OneDrive --account-type personal|work-school.'
    console.error('Provider check incomplete. ' + label)
  })
