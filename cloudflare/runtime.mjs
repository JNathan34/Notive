// Production Worker bundle in workerd, local SQL, no Cloudflare account calls.
// Every provider fetch must be handled by a caller-supplied test fixture.
import {
  Miniflare,
  convertV4MiniflareOptions,
  Log,
  LogLevel,
  Response as WorkerResponse,
} from 'miniflare'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('.', import.meta.url))
export const config = JSON.parse(await readFile(resolve(root, 'wrangler.jsonc'), 'utf8'))
export const origin = config.vars.PUBLIC_ORIGIN
export const dir = resolve(root, config.assets.directory)

export async function runtime(persist, vars = {}, transport, testing = {}) {
  const config = JSON.parse(
    await readFile(
      resolve(
        root,
        testing.paused
          ? '.wrangler/paused.json'
          : testing.accountsOnly
            ? '.wrangler/accounts.json'
            : testing.isolated
              ? '.wrangler/isolated.json'
              : testing.broker
                ? '.wrangler/notive.json'
                : 'wrangler.jsonc',
      ),
      'utf8',
    ),
  )
  if (testing.isolated && ((vars.ACCESS_MODE && vars.ACCESS_MODE !== 'review') || testing.assetsOnly))
    throw Error('Invalid test configuration')
  const ratelimits = Object.fromEntries(config.ratelimits.map(({ name, ...value }) => [name, value]))
  const durableObjects = Object.fromEntries(
    config.durable_objects.bindings.map(({ name, class_name }) => [
      name,
      { className: class_name, useSQLite: true },
    ]),
  )
  if (
    [testing.paused, testing.accountsOnly, testing.assetsOnly, testing.isolated, testing.broker].filter(
      Boolean,
    ).length > 1
  )
    throw Error('Invalid account runtime')
  const live = (vars.ACCESS_MODE ?? config.vars.ACCESS_MODE) === 'public'
  const assets = live
    ? resolve(
        root,
        testing.paused
          ? '.wrangler/site-only'
          : testing.accountsOnly
            ? '.wrangler/accounts'
            : testing.assetsOnly
              ? '.wrangler/site-only'
              : '.wrangler/release',
      )
    : dir
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      name: config.name,
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags,
      modules: true,
      scriptPath: resolve(
        root,
        testing.paused
          ? '.wrangler/paused-compiled/index.js'
          : testing.accountsOnly
            ? '.wrangler/accounts-compiled/index.js'
            : testing.isolated
              ? '.wrangler/isolated-compiled/index.js'
              : live
                ? '.wrangler/compiled/index.js'
                : '.wrangler/dry/index.js',
      ),
      cf: false,
      host: '127.0.0.1',
      port: 0,
      log: new Log(LogLevel.ERROR),
      bindings: { ...config.vars, ...vars },
      durableObjects,
      resourcePersistencePath: persist || undefined,
      ratelimits,
      assets: {
        directory: assets,
        binding: 'ASSETS',
        run_worker_first: !live,
        routerConfig: {
          has_user_worker: !testing.assetsOnly,
          invoke_user_worker_ahead_of_assets: !live,
        },
        assetConfig: {
          html_handling: live ? 'auto-trailing-slash' : 'none',
          not_found_handling: 'none',
        },
      },
      outboundService: async (request) => {
        if (!transport) throw Error('No outbound access permitted')
        const body = request.body ? await request.arrayBuffer() : undefined
        const headers = Object.fromEntries(request.headers)
        const result = await transport(request.url, { method: request.method, headers, body })
        return new WorkerResponse(result.body ? await result.arrayBuffer() : null, {
          status: result.status,
          headers: Object.fromEntries(result.headers),
        })
      },
    }),
  )
  try {
    await mf.ready
    return mf
  } catch (e) {
    await mf.dispose()
    throw e
  }
}
