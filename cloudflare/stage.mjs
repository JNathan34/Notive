import {
  copyFile,
  mkdir,
  readdir,
  stat,
  readFile,
  rm,
  writeFile,
  realpath,
  lstat,
} from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
const root = fileURLToPath(new URL('../', import.meta.url))
const working = resolve(root, 'cloudflare/.wrangler')
await mkdir(working, { recursive: true })
if ((await realpath(working)) !== working) throw Error('Refusing a linked Workers directory.')
const directory = resolve(working, 'public')
const release = resolve(working, 'release')
const accounts = resolve(working, 'accounts')
const siteOnly = resolve(working, 'site-only')
async function clean(folder) {
  if (folder !== directory && folder !== release && folder !== siteOnly && folder !== accounts)
    throw Error('Unexpected staging directory')
  const old = await lstat(folder).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (!old) return
  if (!old.isDirectory() || old.isSymbolicLink() || (await realpath(folder)) !== folder)
    throw Error('Refusing a linked staging directory.')
  await rm(folder, { recursive: true })
}
const web = join(root, 'apps/web/dist')
const site = join(root, 'apps/site/dist')
const required = [
  join(web, 'index.html'),
  join(web, 'sw.js'),
  join(site, 'index.html'),
  join(web, 'notices.txt'),
]
for (const path of required)
  if (!(await stat(path)).isFile()) throw Error('Run npm run build in the repository first.')
if ((await readFile(join(web, 'sw.js'), 'utf-8')).includes('__VERSION__'))
  throw Error('Missing precache version.')
// Only publish browser assets. Never copy the repository, bound secrets or native packages.
const safe = /\.(html|mjs|js|css|txt|webmanifest|json|png|ico|jpg|svg|webp|zip|woff2)$/
const entries = []
async function collect(src, dest) {
  if ((await realpath(src)) !== src) throw Error('Refusing a linked asset directory.')
  for (const item of await readdir(src, { withFileTypes: true })) {
    if (item.name.startsWith('.') || !/^[-.\w]+$/.test(item.name)) throw Error('Unexpected asset name')
    const file = join(src, item.name),
      target = join(dest, item.name)
    if (item.isDirectory()) await collect(file, target)
    else if (item.isFile() && safe.test(item.name)) {
      const meta = await lstat(file)
      if (
        !meta.isFile() ||
        meta.nlink !== 1 ||
        meta.size > 25 * 1024 * 1024 ||
        (await realpath(file)) !== file
      )
        throw Error('Linked or oversized asset: ' + item.name)
      if (item.name.endsWith('.zip') && file !== join(site, 'media', 'Field-atlas.zip'))
        throw Error('Unexpected archive in static assets.')
      entries.push([file, target])
    } else throw Error('Unexpected static asset: ' + item.name)
  }
}
await collect(web, directory)
await collect(site, join(directory, 'welcome'))
await clean(directory)
await clean(release)
await clean(siteOnly)
await clean(accounts)
for (const [from, to] of entries) {
  await mkdir(resolve(to, '..'), { recursive: true })
  await copyFile(from, to)
  const asset =
    to === join(directory, 'index.html')
      ? join(release, 'app/index.html')
      : join(release, to.slice(directory.length + 1))
  await mkdir(resolve(asset, '..'), { recursive: true })
  await copyFile(from, asset)
}
console.log('Staged ' + entries.length + ' Notive assets for Cloudflare.')

// The live homepage is the website. The hosted PWA always starts at /app/.
await copyFile(join(site, 'index.html'), join(release, 'index.html'))
await mkdir(join(release, 'pair'), { recursive: true })
await copyFile(join(web, 'index.html'), join(release, 'pair/index.html'))
const { precache } = await import('../scripts/precache.mjs')
await precache(join(directory, 'sw.js'), { protectedReview: true })
await precache(join(release, 'sw.js'), { homepage: true })
await copyFile(join(root, 'cloudflare/_headers'), join(release, '_headers'))
const { stageUpdates } = await import('../scripts/update-feed.mjs')
const flags = process.argv.slice(2)
if (flags.length && (flags.length !== 2 || flags[0] !== '--public-installers' || !flags[1]))
  throw Error('Unexpected static packaging option.')
const cfg = JSON.parse(await readFile(join(root, 'cloudflare/wrangler.jsonc'), 'utf8'))
const url = new URL(cfg.vars.PUBLIC_ORIGIN)
if (url.origin !== cfg.vars.PUBLIC_ORIGIN || url.protocol !== 'https:')
  throw Error('Use a canonical HTTPS origin.')
const build = {
  ...cfg,
  $schema: '../node_modules/wrangler/config-schema.json',
  name: 'notive',
  main: '../src/index.ts',
  minify: true,
  assets: {
    ...cfg.assets,
    directory: './release',
    html_handling: 'auto-trailing-slash',
    run_worker_first: false,
  },
  vars: { ...cfg.vars, ACCESS_MODE: 'public', ACCOUNT_ONLY: 'false', SERVICE_PAUSED: 'false' },
  routes: [{ pattern: url.hostname, custom_domain: true }],
}
await writeFile(join(working, 'notive.json'), JSON.stringify(build, null, 2) + '\n')
// Separate destination for future isolated account tests. Staging does not reserve this hostname.
const reviewOrigin = new URL('https://notive-test.plexpoint.uk')
if (reviewOrigin.hostname === url.hostname) throw Error('A test origin cannot replace the shared site.')
const isolated = {
  ...cfg,
  $schema: build.$schema,
  name: 'notive-test',
  main: build.main,
  minify: true,
  assets: { ...cfg.assets, directory: './public' },
  vars: { PUBLIC_ORIGIN: reviewOrigin.origin, ACCESS_MODE: 'review' },
  secrets: { required: ['TOKEN_KEY', 'REVIEW_KEY'] },
  ratelimits: cfg.ratelimits.map((rule, index) => ({ ...rule, namespace_id: String(7943111 + index) })),
  routes: [{ pattern: reviewOrigin.hostname, custom_domain: true }],
}
await writeFile(join(working, 'isolated.json'), JSON.stringify(isolated, null, 2) + '\n')
// Zero-compute preview. No script, token key, user records or provider bindings.
const { cp } = await import('node:fs/promises')
await cp(release, siteOnly, { recursive: true, filter: (src) => src !== join(release, 'pair') })
await cp(release, accounts, { recursive: true })
// Only an explicitly prepared production release carries native downloads.
// Keep the isolated, account-only and paused variants free of installers.
await stageUpdates(siteOnly)
await stageUpdates(accounts)
const downloads = await stageUpdates(release, flags[1])
if (downloads.length) {
  const { renderWebsite } = await import('../scripts/render-website.mjs')
  const { updateFile, releasePath } = await import('../packages/security/updates.ts')
  const pages = await renderWebsite(downloads)
  const page = pages.find((item) => item.path === 'download')
  if (!page) throw Error('Download page is missing.')
  const headers = join(release, '_headers')
  let rules = (await readFile(headers, 'utf8')).trimEnd() + '\n'
  for (const r of downloads) {
    const type =
      r.target === 'android-review'
        ? 'application/vnd.android.package-archive'
        : 'application/octet-stream'
    rules +=
      new URL(releasePath(r)).pathname +
      '\n  Content-Type: ' +
      type +
      '\n  Content-Disposition: attachment; filename="' +
      updateFile(r) +
      '"\n'
  }
  rules += '/updates/v1/SHA256SUMS.txt\n  Content-Disposition: attachment; filename="SHA256SUMS.txt"\n'
  await writeFile(headers, rules)
  await writeFile(join(release, 'welcome/download/index.html'), page.html)
  console.log(
    'Staged ' + downloads.length + ' verified public test builds, checksums and direct links.',
  )
}
await writeFile(
  join(directory, 'availability.json'),
  JSON.stringify({ storage: 'broker', accounts: 'passkey' }) + '\n',
)
const accountBuild = {
  ...build,
  assets: { ...build.assets, directory: './accounts' },
  vars: { ...build.vars, ACCOUNT_ONLY: 'true' },
}
delete accountBuild.secrets
await writeFile(join(working, 'accounts.json'), JSON.stringify(accountBuild, null, 2) + '\n')
await writeFile(
  join(accounts, 'availability.json'),
  JSON.stringify({ storage: 'local', accounts: 'passkey' }) + '\n',
)
await writeFile(
  join(release, 'availability.json'),
  JSON.stringify({ storage: 'broker', accounts: 'passkey' }) + '\n',
)
await writeFile(join(siteOnly, 'availability.json'), JSON.stringify({ storage: 'local' }) + '\n')
const staticConfig = {
  $schema: build.$schema,
  name: build.name,
  compatibility_date: cfg.compatibility_date,
  workers_dev: false,
  preview_urls: false,
  upload_source_maps: false,
  routes: build.routes,
  assets: {
    directory: './site-only',
    html_handling: 'auto-trailing-slash',
    not_found_handling: 'none',
  },
}
await writeFile(join(working, 'site-only.json'), JSON.stringify(staticConfig, null, 2) + '\n')
// A dashboard secret change deploys immediately. Keep storage disabled while
// the operator enters the key on an existing passkey-only installation.
const prepareKey = {
  ...accountBuild,
  vars: { ...accountBuild.vars, ACCOUNT_ONLY: 'prepare-key' },
}
await writeFile(join(working, 'prepare-key.json'), JSON.stringify(prepareKey, null, 2) + '\n')
// Allow operators to enter encrypted registrations separately from key entry.
// This account-only build has no provider endpoints. It cannot activate itself.
const prepareConnections = {
  ...accountBuild,
  vars: { ...accountBuild.vars, ACCOUNT_ONLY: 'prepare-connections' },
}
await writeFile(
  join(working, 'prepare-connections.json'),
  JSON.stringify(prepareConnections, null, 2) + '\n',
)
// Preserve the storage namespaces if the hosted account service has to be paused.
const paused = {
  ...accountBuild,
  assets: { ...accountBuild.assets, directory: './site-only' },
  vars: { ...accountBuild.vars, SERVICE_PAUSED: 'true' },
}
await writeFile(join(working, 'paused.json'), JSON.stringify(paused, null, 2) + '\n')
