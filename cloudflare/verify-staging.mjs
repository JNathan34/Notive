// Explicitly read-only check for the public Notive operator. Run on the owner's
// PC with the existing Wrangler login. Never print raw CLI or server replies.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const host = 'https://notive.plexpoint.uk'
const values = {
  ACCESS_MODE: 'public',
  PUBLIC_ORIGIN: host,
  ACCOUNT_ONLY: 'prepare-connections',
  SERVICE_PAUSED: 'false',
}
const resources = {
  ASSETS: 'assets',
  AUTHORITY: 'durable_object_namespace',
  WORKSPACE: 'durable_object_namespace',
  API_RATE: 'ratelimit',
  AUTH_RATE: 'ratelimit',
}
const registrations = ['GOOGLE', 'ONEDRIVE', 'DROPBOX'].flatMap((kind) => [
  kind + '_CLIENT_ID',
  kind + '_CLIENT_SECRET',
])

export function staged(bindings) {
  const required = new Map([
    ...Object.entries(resources),
    ...Object.keys(values).map((k) => [k, 'plain_text']),
    ...registrations.map((k) => [k, 'secret_text']),
  ])
  if (!Array.isArray(bindings)) throw Error('Missing configuration')
  const present = bindings.some((b) => b.name === 'TOKEN_KEY')
  if (present) required.set('TOKEN_KEY', 'secret_text')
  for (const b of bindings) {
    if (!required.has(b.name) || required.get(b.name) !== b.type)
      throw Error('Unexpected or unprotected binding')
    if (b.type === 'plain_text' && b.text !== values[b.name]) throw Error('Unexpected origin or mode')
    required.delete(b.name)
  }
  if (required.size) throw Error('Incomplete production configuration')
  return present
}

function wrangler(...args) {
  const run = spawnSync(
    process.execPath,
    [
      resolve(import.meta.dirname, 'node_modules/wrangler/bin/wrangler.js'),
      ...args,
      '--name',
      'notive',
      '--config',
      '.wrangler/prepare-connections.json',
      '--json',
    ],
    {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      env: {
        ...process.env,
        CI: 'true',
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_LOG: 'log',
        WRANGLER_SKIP_UPDATE_CHECK: 'true',
        WRANGLER_HIDE_BANNER: 'true',
      },
    },
  )
  if (run.status !== 0) throw Error('Check Wrangler sign-in and configuration')
  return JSON.parse(run.stdout)
}

function active() {
  const history = wrangler('deployments', 'list')
  if (
    !Array.isArray(history) ||
    !history.length ||
    history.some((d) => !Number.isFinite(Date.parse(d.created_on)))
  )
    throw Error('Missing deployment history')
  const row = history.sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on))[0]
  const v = row.versions[0]
  if (
    row.versions.length !== 1 ||
    v.percentage !== 100 ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v.version_id)
  )
    throw Error('Split or unknown deployment')
  return v.version_id
}

async function status(path) {
  const response = await fetch(host + path, {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
    headers: { 'X-Folio-Client': '1' },
  })
  if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('Status unavailable')
  return response.json()
}

async function verify(requireKey) {
  const version = active()
  const details = wrangler('versions', 'view', version)
  const hasKey = staged(details.resources.bindings)
  const [ready, manifest, setup, profile] = await Promise.all(
    ['/readyz', '/availability.json', '/api/v1/setup', '/api/v1/auth/profile'].map(status),
  )
  if (
    !ready.ok ||
    manifest.accounts !== 'passkey' ||
    manifest.storage !== 'local' ||
    !setup.hosted ||
    !setup.cloudOnly ||
    setup.user ||
    setup.needsSetup ||
    profile.signedIn ||
    !Array.isArray(setup.available) ||
    setup.available.length ||
    active() !== version
  )
    throw Error('Deployment changed or storage already available')
  console.log(
    'Verified the public staging deployment. Passkey service ready. Six encrypted provider settings. Storage sign-in off.',
  )
  if (hasKey)
    console.log(
      'The encrypted TOKEN_KEY binding is present. Check the protected backup before a separate broker deployment. This check cannot inspect any secret value.',
    )
  else {
    console.log(
      'TOKEN_KEY is still missing. Keep the current service in staging while the owner adds the production secret.',
    )
    if (requireKey) process.exitCode = 2
  }
}

if (import.meta.main) {
  const arg = process.argv[2]
  if (process.argv.length !== 3 || !['--live', '--require-key'].includes(arg)) {
    console.error('Use --live for a read-only staging check or --require-key after manual entry.')
    process.exitCode = 1
  } else {
    try {
      await verify(arg === '--require-key')
    } catch {
      console.error(
        'Could not verify Notive staging. Stop before activation. Check the local Cloudflare build, Wrangler login, active version, secret types, passkeys and readiness.',
      )
      process.exitCode = 1
    }
  }
}
