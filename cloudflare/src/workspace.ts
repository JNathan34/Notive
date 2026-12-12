import { DurableObject } from 'cloudflare:workers'
import { z } from 'zod'
import type { Grant } from './authority.ts'
import { failure, limit, Router } from './http.ts'
import { registry, schedule } from './sqlite.ts'
import { registerCloudRoots } from '../../apps/server/oauth.ts'
import { registerSync, cloudPrefix } from '../../apps/server/sync-routes.ts'
import { Uploads, type Owner } from '../../apps/server/uploads.ts'
import { cloudKind, opaque } from '../../apps/server/inputs.ts'
import { invalid } from '../../apps/server/protocol.ts'
import type { ServiceRequest } from '../../apps/server/service.ts'
import { credentialKey } from '../../packages/security/secrets.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { GoogleAccount } from '../../packages/providers/google.ts'
import { DropboxAccount } from '../../packages/providers/dropbox.ts'
import { OneDriveAccount, signedTransfer } from '../../packages/providers/onedrive.ts'
import { authorisedFetch } from '../../packages/providers/cloud.ts'
import type { Registry } from '../../packages/storage/registry.ts'

const vault = z.object({ kind: cloudKind, key: opaque })
const tooLarge = () =>
  new RequestError(
    413,
    'This connection supports files up to 16 MiB. Keep larger files locally or use a different destination.',
  )

function capped(result: Response) {
  if (!result.body || !result.ok) return result
  if (Number(result.headers.get('content-length')) > limit) {
    void result.body.cancel().catch(() => {})
    throw tooLarge()
  }
  let count = 0
  const readable = result.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        count += chunk.byteLength
        if (count > limit) throw tooLarge()
        controller.enqueue(chunk)
      },
    }),
  )
  return new Response(readable, { headers: result.headers, status: result.status })
}

const transport: typeof fetch = async (input, init) => capped(await fetch(input, init))

// One object per linked storage account. Disconnecting gives even the same
// account a new opaque channel on reconnect. A request cannot choose its shard.
export class Workspace extends DurableObject<Env> {
  private db: Registry
  private uploads!: Uploads
  private busy = false
  private revoked = false
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.db = registry(ctx.storage)
    ctx.blockConcurrencyWhile(async () => {
      this.uploads = new Uploads(this.db, await credentialKey(env.TOKEN_KEY))
      this.uploads.sweep()
    })
  }
  private async scheduleCleanup() {
    const row = this.db.one<{ t: number | null }>('SELECT min(expires) AS t FROM uploads')
    await schedule(this.ctx.storage, row?.t ?? null)
  }
  override async alarm() {
    this.uploads.sweep()
    await this.scheduleCleanup()
  }
  async purge() {
    this.revoked = true
    this.db.tx(() => {
      this.db.run('DELETE FROM uploads')
      this.db.run('DELETE FROM users')
    })
    await this.ctx.storage.deleteAlarm()
  }
  private async route(request: Request, grant: Grant) {
    if (!this.ctx.id.equals(this.env.WORKSPACE.idFromName(grant.channel))) throw invalid(403)
    const auth = this.env.AUTHORITY.getByName(this.env.PUBLIC_ORIGIN)
    const verify = async () => {
      if (this.revoked || !(await auth.check(grant))) throw invalid()
    }
    await verify()
    this.db.run('INSERT OR IGNORE INTO users VALUES (?,?,NULL,?)', grant.user, grant.user, Date.now())
    const send = authorisedFetch(
      grant.provider,
      async (renew) => {
        const r = await auth.credential(grant, renew)
        if (!r.ok) throw new RequestError(r.status, r.message, r.retryMs)
        return r.token
      },
      transport,
    )
    const account =
      grant.provider === 'google'
        ? new GoogleAccount(send, grant.account)
        : grant.provider === 'dropbox'
          ? new DropboxAccount(send, grant.account)
          : new OneDriveAccount(send, grant.account, async (url, init) => {
              await verify()
              return capped(await signedTransfer(url, init))
            })
    const router = new Router()
    registerCloudRoots(router, async (_req, provider) => {
      if (provider !== grant.provider) throw invalid(403)
      return {
        client: account,
        reserved: async () => {
          await verify()
          return new Set<string>()
        },
      }
    })
    const owner = async (req: ServiceRequest): Promise<Owner> => {
      const { kind, key } = vault.parse(req.params)
      if (kind !== grant.provider || this.revoked) throw invalid(403)
      return { user: grant.user, provider: grant.provider, root: key, account: grant.account }
    }
    registerSync(
      router,
      cloudPrefix,
      this.uploads,
      owner,
      async (req) => {
        const location = await owner(req)
        return account.open(location.root)
      },
      limit,
    )
    const result = await router.run(request)
    await verify()
    return result
  }
  async handle(request: Request, grant: Grant): Promise<Response> {
    // Large reads and final assembly are bounded per account. Concurrent writes
    // use the provider revision checks, including on another active device.
    const heavy = /\/(?:sync\/read|sync\/write|finish)$/.test(new URL(request.url).pathname)
    if (heavy && this.busy)
      return failure(new RequestError(429, 'A transfer is in progress. Retrying shortly.', 1500))
    if (heavy) this.busy = true
    try {
      return await this.route(request, grant)
    } catch (e) {
      return failure(e)
    } finally {
      if (heavy) this.busy = false
      if (new URL(request.url).pathname.endsWith('/transfers')) await this.scheduleCleanup()
    }
  }
}
