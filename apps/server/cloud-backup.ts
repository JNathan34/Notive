import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Cloud } from '../../packages/types/index.ts'
import { validateListing, verifiedRead } from '../../packages/providers/index.ts'
import { RequestError } from '../../packages/providers/http.ts'
import { sha } from '../../packages/core/bytes.ts'
import { fold } from '../../packages/security/paths.ts'
import type { Sessions } from './auth.ts'
import type { Broker } from './oauth.ts'
import { cloudKind } from './oauth.ts'
import { api } from './protocol.ts'
import type { Backups } from './backups.ts'

interface Destination {
  vault: string
  provider: Cloud
  account: string
  root: string
  folder: string
  enabled: number
  status?: string
  last_copy?: string
  changed?: number
}
interface Source {
  id: string
  vault: string
  hash: string
  size: number
  created: number
}
const limit = 96 * 1024 * 1024
const choice = z.strictObject({ provider: cloudKind, account: z.string().min(1).max(1024) })
const operation = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }

export class CloudBackup {
  private sessions: Sessions
  private broker: Broker
  private backups: Backups
  private busy = new Set<string>()
  constructor(sessions: Sessions, broker: Broker, backups: Backups) {
    this.sessions = sessions
    this.broker = broker
    this.backups = backups
  }
  private target(vault: string, provider: Cloud) {
    return this.sessions.db.one<Destination>(
      'SELECT * FROM backup_targets WHERE vault=? AND provider=?',
      vault,
      provider,
    )
  }
  private owner(user: string, vault: string, provider: Cloud, account: string) {
    this.backups.vaults.find(user, vault)
    if (
      !this.sessions.db.one(
        'SELECT account FROM cloud WHERE user=? AND provider=? AND account=?',
        user,
        provider,
        account,
      )
    )
      throw new RequestError(403, 'Reconnect the same storage account to copy backups.')
  }
  list(user: string, vault: string) {
    this.backups.vaults.find(user, vault)
    const { db, conf } = this.sessions
    return (Object.keys(conf.providers) as Cloud[]).map((provider) => {
      const target = this.target(vault, provider)
      const linked = db.one<{ account: string }>(
        'SELECT account FROM cloud WHERE user=? AND provider=?',
        user,
        provider,
      )
      return {
        provider,
        account: linked?.account,
        enabled: !!target?.enabled,
        folder: target?.folder,
        mismatch: !!linked && !!target && linked.account !== target.account,
        status: target?.status,
        time: target?.changed,
        last: target?.last_copy,
      }
    })
  }
  private async exclusive<T>(vault: string, provider: Cloud, work: () => Promise<T>) {
    const key = vault + '|' + provider
    if (this.busy.has(key))
      throw new RequestError(409, 'A copy is already running for this destination.')
    this.busy.add(key)
    try {
      return await work()
    } finally {
      this.busy.delete(key)
    }
  }
  private async ensure(user: string, vault: string, provider: Cloud, account: string) {
    this.owner(user, vault, provider, account)
    const prior = this.target(vault, provider)
    if (prior) {
      if (prior.account !== account)
        throw new RequestError(
          409,
          'This destination belongs to a different account. Reconnect the original account.',
        )
      return prior
    }
    const name = 'Folio Backups ' + vault
    const folder = await this.broker.account(provider, user).create(name)
    if (!folder.id || folder.name !== name)
      throw new RequestError(409, 'The backup folder could not be verified.')
    this.owner(user, vault, provider, account)
    this.sessions.db.run(
      'INSERT INTO backup_targets (vault,provider,account,root,folder) VALUES (?,?,?,?,?)',
      vault,
      provider,
      account,
      folder.id,
      name,
    )
    return this.target(vault, provider)!
  }
  async configure(user: string, vault: string, provider: Cloud, account: string, enabled: boolean) {
    return this.exclusive(vault, provider, async () => {
      this.backups.vaults.find(user, vault)
      if (enabled) await this.ensure(user, vault, provider, account)
      if (enabled) this.owner(user, vault, provider, account)
      this.sessions.db.run(
        'UPDATE backup_targets SET enabled=? WHERE vault=? AND provider=?',
        enabled ? 1 : 0,
        vault,
        provider,
      )
      return { enabled }
    })
  }
  async send(user: string, source: Source, provider: Cloud, account: string, automatic = false) {
    const { vault } = source,
      { db } = this.sessions
    return this.exclusive(vault, provider, async () => {
      this.owner(user, vault, provider, account)
      if (automatic && !this.target(vault, provider)?.enabled) return
      try {
        if (source.size > limit)
          throw new RequestError(413, 'The ZIP exceeds the 96 MiB cloud copy limit.')
        const bytes = await this.backups.read(user, vault, source.id)
        if (bytes.length !== source.size || (await sha(bytes)) !== source.hash)
          throw Error('Local snapshot failed verification.')
        const target = await this.ensure(user, vault, provider, account)
        const store = await this.broker.account(provider, user).open(target.root)
        const health = await store.health()
        if (health.account !== account) throw new RequestError(409, 'The destination account changed.')
        const path = new Date(source.created).toISOString().slice(0, 10) + '-' + source.id + '.zip'
        const listing = await store.list()
        validateListing(listing)
        if (listing.incremental) throw Error('A full archive listing is required.')
        let file = listing.files.find((f) => fold(f.path) === fold(path))
        // Never replace an existing object, even after a lost upload reply.
        if (!file) {
          if (health.free !== undefined && health.free < source.size)
            throw new RequestError(507, 'Make space at the backup destination.')
          this.owner(user, vault, provider, account)
          if (automatic && !this.target(vault, provider)?.enabled) return
          file = await store.write(
            path,
            new Blob([new Uint8Array(bytes)]),
            undefined,
            'backup-' + source.id,
          )
        }
        if (
          file.path !== path ||
          file.size !== source.size ||
          (await verifiedRead(store, file)).hash !== source.hash
        )
          throw new RequestError(
            409,
            'The cloud ZIP differs. The local backup is safe. Inspect both copies.',
          )
        this.owner(user, vault, provider, account)
        db.tx(() => {
          db.run(
            'INSERT OR REPLACE INTO backup_copies VALUES (?,?,?,?,?,?,?,?)',
            vault,
            provider,
            account,
            target.root,
            source.id,
            path,
            source.hash,
            Date.now(),
          )
          db.run(
            "UPDATE backup_targets SET status='verified',changed=?,last_copy=? WHERE vault=? AND provider=?",
            Date.now(),
            path,
            vault,
            provider,
          )
        })
        return { verified: true, path }
      } catch (e) {
        const status =
          e instanceof RequestError && e.status === 413
            ? 'too large'
            : e instanceof RequestError && e.status === 507
              ? 'storage full'
              : 'failed'
        db.run(
          'UPDATE backup_targets SET status=?,changed=? WHERE vault=? AND provider=? AND account=?',
          status,
          Date.now(),
          vault,
          provider,
          account,
        )
        throw e
      }
    })
  }
  async onSnapshot(user: string, source: Source) {
    const targets = this.sessions.db.all<Destination>(
      'SELECT * FROM backup_targets WHERE vault=? AND enabled=1',
      source.vault,
    )
    for (const target of targets) {
      try {
        await this.send(user, source, target.provider, target.account, true)
      } catch {
        console.error(
          'Cloud backup copy failed. Local verification was independent. Check Sync activity.',
        )
      }
    }
  }
  register(app: FastifyInstance) {
    const prefix = api + '/vaults/:key/backups'
    const vault = async (req: FastifyRequest) => {
      const user = await this.sessions.require(req)
      const { key, target } = z.object({ key: z.uuid(), target: z.uuid().optional() }).parse(req.params)
      this.backups.vaults.find(user, key)
      return { user, key, target }
    }
    app.get(prefix + '/destinations', async (req) => {
      const { user, key } = await vault(req)
      return { destinations: this.list(user, key) }
    })
    app.post(prefix + '/destinations', operation, async (req) => {
      const { user, key } = await vault(req)
      const { provider, account, enabled } = choice.extend({ enabled: z.boolean() }).parse(req.body)
      return this.configure(user, key, provider, account, enabled)
    })
    app.post(prefix + '/:target/copy', operation, async (req) => {
      const { user, key, target } = await vault(req)
      const { provider, account } = choice.parse(req.body)
      const snapshot = this.backups.list(user, key).find((b) => b.id === target)
      if (!snapshot) throw new RequestError(404, 'This backup has expired.')
      return this.send(user, snapshot, provider, account)
    })
  }
}
