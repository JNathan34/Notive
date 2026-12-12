import { mkdir, readFile, writeFile, realpath, lstat } from 'node:fs/promises'
import { resolve, join, relative, isAbsolute } from 'node:path'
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
  SETUP_KEY: z.string().min(24).optional(),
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
async function diskSecret(dir: string, file: string) {
  const path = join(dir, file)
  try {
    await writeFile(path, secret() + '\n', { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  if ((await lstat(path)).isSymbolicLink()) throw Error('Unsafe key path.')
  return (await readFile(path, 'utf8')).trim()
}
export async function config(raw: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const env = envSchema.parse(raw)
  const origin = safeOrigin(env.PUBLIC_ORIGIN),
    secure = origin.startsWith('https:')
  const state = resolve(env.STATE_DIR ?? join(env.DATA_DIR, 'state')),
    root = resolve(env.VAULT_DIR ?? join(env.DATA_DIR, 'vaults')),
    backups = resolve(env.BACKUP_DIR ?? join(env.DATA_DIR, 'backups')),
    config = resolve(env.CONFIG_DIR ?? join(env.DATA_DIR, 'config'))
  const volumes = [root, state, backups, config]
  for (const dir of volumes) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    if ((await realpath(dir)) !== dir) throw Error('Use canonical volume paths without symlinks.')
  }
  for (const [i, a] of volumes.entries())
    for (const [j, b] of volumes.entries()) {
      const r = relative(a, b)
      if (i !== j && !isAbsolute(r) && !r.startsWith('..'))
        throw Error('Use separate non-overlapping server volumes.')
    }
  const providers: Config['providers'] = {}
  for (const p of ['google', 'dropbox', 'onedrive'] as const) {
    const prefix = p.toUpperCase(),
      clientId = raw[prefix + '_CLIENT_ID'],
      clientSecret = raw[prefix + '_CLIENT_SECRET']
    if (!!clientId !== !!clientSecret) throw Error('Configure both OAuth parameters for ' + p + '.')
    if (clientId && clientSecret) providers[p] = { clientId, clientSecret }
  }
  let oidc: Config['oidc']
  if (env.OIDC_ISSUER || env.OIDC_CLIENT_ID || env.OIDC_CLIENT_SECRET) {
    const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: clientId, OIDC_CLIENT_SECRET: clientSecret } = env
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
    setup: env.SETUP_KEY ?? (await diskSecret(config, 'setup.key')),
    key: await credentialKey(env.TOKEN_KEY ?? (await diskSecret(config, 'tokens.key'))),
    interval: env.BACKUP_INTERVAL_HOURS * 3600000,
    retention: env.BACKUP_RETENTION,
    providers,
    mcp,
    oidc,
    hosted: env.HOSTED_CLOUD === 'true',
  }
}
