import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
const dir = fileURLToPath(new URL('.', import.meta.url))
const wrangler = resolve(dir, 'node_modules/wrangler/bin/wrangler.js')
const env = {
  ...process.env,
  WRANGLER_SEND_METRICS: 'false',
  WRANGLER_HIDE_BANNER: 'true',
  WRANGLER_SKIP_UPDATE_CHECK: 'true',
  CI: 'true',
}
for (const [config, output] of [
  ['wrangler.jsonc', 'dry'],
  ['.wrangler/notive.json', 'compiled'],
  ['.wrangler/accounts.json', 'accounts-compiled'],
  ['.wrangler/prepare-connections.json', 'connections-compiled'],
  ['.wrangler/paused.json', 'paused-compiled'],
  ['.wrangler/isolated.json', 'isolated-compiled'],
  ['.wrangler/site-only.json', 'static-check'],
]) {
  const build = spawnSync(
    process.execPath,
    [
      wrangler,
      'deploy',
      '--dry-run',
      '--config',
      config,
      '--outdir',
      resolve(dir, '.wrangler', output),
    ],
    { cwd: dir, env, stdio: 'inherit', windowsHide: true },
  )
  if (build.status !== 0) process.exit(build.status ?? 1)
}
