import { constants } from 'node:fs'
import { mkdir, open, writeFile, realpath, lstat } from 'node:fs/promises'
import { resolve, join, relative, isAbsolute, sep } from 'node:path'
import { z } from 'zod'
import { safeOrigin } from '../../packages/security/paths.ts'
import { credentialKey, secret } from '../../packages/security/secrets.ts'
import type { Cloud } from '../../packages/types/index.ts'
const optionalUrl = z.preprocess((v) => (v === '' ? undefined : v), z.url().optional())
const envSchema = z.object({
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4180),
  PUBLIC_ORIGIN: z.string().default('http://localhost:4180'),
  DATA_DIR: z.string().default('./data'),
  VAULT_DIR: z.string().optional(),
  STATE_DIR: z.string().optional(),
  BACKUP_DIR: z.string().optional(),
  CONFIG_DIR: z.string().optional(),
  ALLOWED_ORIGINS: z.string().default(''),
  TRUSTED_PROXIES: z.string().default(''),
  SETUP_KEY: z.string().min(24).max(200).optional(),
  TOKEN_KEY: z.string().optional(),
  BACKUP_INTERVAL_HOURS: z.coerce.number().min(0).max(8760).default(24),
  BACKUP_RETENTION: z.coerce.number().int().min(2).max(365).default(14),
  OIDC_ISSUER: optionalUrl,
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  MCP_ISSUER: optionalUrl,
  MCP_RESOURCE: optionalUrl,
  MCP_JWKS: optionalUrl,
  HOSTED_CLOUD: z.enum(['true', 'false']).default('false'),
})
export interface Registration {
  clientId: string
  clientSecret: string
}
export interface Config {
  host: string
  port: number
  origin: string
  secure: boolean
  state: string
  root: string
  config: string
  backups: string
  allowed: string[]
  proxies: string[]
  setup: string
  key: CryptoKey
  interval: number
  retention: number
  hosted: boolean
  oidc?: Registration & { issuer: string }
  providers: Partial<Record<Cloud, Registration>>
  mcp?: { issuer: string; resource: string; jwks: string }
}
function inside(dir: string, file: string) {
  const r = relative(dir, file)
  return !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep)
}

// Keep file-backed secrets out of the environment, vault and backup snapshots.
// Check the opened handle as well as the path so a substitution cannot pass by race.
async function privateValue(path: string) {
  if (!isAbsolute(path) || resolve(path) !== path || (await realpath(path)) !== path)
    throw Error('Use an absolute, canonical secret file path.')
  const before = await lstat(path)
  if (!before.isFile() || before.nlink !== 1 || before.size > 16384) throw Error('Unsafe secret file.')
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const info = await file.stat()
    if (
      !info.isFile() ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      info.nlink !== 1 ||
      info.size > 16384
    )
      throw Error('Unsafe secret file.')
    const value = (await file.readFile('utf8')).replace(/\r?\n$/, '')
    if (
      !value.trim() ||
      value.trim() !== value ||
      /[\x00-\x1f\x7f]/.test(value) ||
      value.length > 16384
    )
      throw Error('Use one nonempty secret per file.')
    return value
  } finally {
    await file.close()
  }
}

async function diskSecret(dir: string, file: string, existing = false) {
  const path = join(dir, file)
  if (existing) return privateValue(path)
  try {
    await writeFile(path, secret() + '\n', { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  return privateValue(path)
}
export async function config(raw: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const input = { ...raw }
  const env = envSchema.parse(input)
  const origin = safeOrigin(env.PUBLIC_ORIGIN),
    secure = origin.startsWith('https:')
  const state = resolve(env.STATE_DIR ?? join(env.DATA_DIR, 'state')),
    root = resolve(env.VAULT_DIR ?? join(env.DATA_DIR, 'vaults')),
    backups = resolve(env.BACKUP_DIR ?? join(env.DATA_DIR, 'backups')),
    config = resolve(env.CONFIG_DIR ?? join(env.DATA_DIR, 'config'))
  const volumes = [root, state, backups, config]
  for (const [i, a] of volumes.entries())
    for (const [j, b] of volumes.entries()) {
      if (i !== j && inside(a, b)) throw Error('Use separate non-overlapping server volumes.')
    }
  for (const dir of volumes) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if ((await realpath(dir)) !== dir) throw Error('Use canonical volume paths without symlinks.')
  }
  for (const name of [
    'SETUP_KEY',
    'TOKEN_KEY',
    'GOOGLE_CLIENT_SECRET',
    'DROPBOX_CLIENT_SECRET',
    'ONEDRIVE_CLIENT_SECRET',
    'OIDC_CLIENT_SECRET',
  ]) {
    const path = input[name + '_FILE']
    if (!path) continue
    if (input[name]) throw Error('Configure either the value or the file for ' + name + '.')
    if ([state, root, backups].some((dir) => inside(dir, path)))
      throw Error('Keep secret files outside vault, state and backup directories.')
    input[name] = await privateValue(path)
  }
  const secrets = envSchema.parse(input)
  const providers: Config['providers'] = {}
  for (const p of ['google', 'dropbox', 'onedrive'] as const) {
    const prefix = p.toUpperCase(),
      clientId = input[prefix + '_CLIENT_ID'],
      clientSecret = input[prefix + '_CLIENT_SECRET']
    if (!!clientId !== !!clientSecret) throw Error('Configure both OAuth parameters for ' + p + '.')
    if (clientId && clientSecret) providers[p] = { clientId, clientSecret }
  }
  let oidc: Config['oidc']
  if (env.OIDC_ISSUER || env.OIDC_CLIENT_ID || secrets.OIDC_CLIENT_SECRET) {
    const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret } = secrets
    if (!issuer || !clientId || !clientSecret || !secure)
      throw Error('Set HTTPS and all three OIDC parameters.')
    const u = new URL(issuer)
    if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search)
      throw Error('Use an HTTPS issuer URL without credentials, query or fragment.')
    oidc = { issuer, clientId, clientSecret }
  }
  let mcp: Config['mcp']
  if (env.MCP_ISSUER || env.MCP_RESOURCE || env.MCP_JWKS) {
    const { MCP_ISSUER: issuer, MCP_RESOURCE: resource, MCP_JWKS: jwks } = env
    if (
      !issuer ||
      !resource ||
      !jwks ||
      ![issuer, resource, jwks].every(
        (url) =>
          url.startsWith('https://') &&
          !new URL(url).username &&
          !new URL(url).password &&
          !new URL(url).hash &&
          !new URL(url).search,
      ) ||
      new URL(resource).pathname !== '/mcp'
    )
      throw Error('Remote MCP requires HTTPS issuer, JWKS and public resource URL ending in /mcp.')
    mcp = { issuer, resource, jwks }
  }
  const allowed = env.ALLOWED_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(safeOrigin)
  if (secure && allowed.some((item) => !item.startsWith('https://')))
    throw Error('Use only HTTPS origins with an HTTPS server.')
  const prior = await lstat(join(state, 'folio.sqlite')).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  // An existing database must keep its original encryption key. Never silently
  // generate a replacement when an external key or config volume is missing.
  const key = await credentialKey(
    secrets.TOKEN_KEY ?? (await diskSecret(config, 'tokens.key', !!prior)),
  )
  const setup = secrets.SETUP_KEY ?? (await diskSecret(config, 'setup.key'))
  if (setup.length < 24 || setup.length > 200) throw Error('Invalid setup key length.')
  return {
    host: env.HOST,
    port: env.PORT,
    origin,
    secure,
    state,
    root,
    backups,
    config,
    allowed: [...new Set([origin, ...allowed])],
    proxies: env.TRUSTED_PROXIES.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    setup,
    key,
    interval: env.BACKUP_INTERVAL_HOURS * 3600000,
    retention: env.BACKUP_RETENTION,
    providers,
    mcp,
    oidc,
    hosted: env.HOSTED_CLOUD === 'true',
  }
}
