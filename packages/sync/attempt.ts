import { id } from '../core/bytes.ts'
import type { Provider } from '../providers/index.ts'
import { StaleWrite, type Library } from '../storage/db.ts'
import type { Connection, Entry, SyncStatus } from '../types/index.ts'
import type { Run } from './engine.ts'

// A result becomes obsolete when another tab pauses, disconnects, starts a
// replacement run, or changes the account. Do not let it post an error or
// reattach a sync base to the user's new local copy.
export class Superseded extends Error {}

async function binding(db: Library, vault: string, provider: Provider) {
  const v = await db.vault(vault)
  if (!v.connection) throw Error('This is a local vault.')
  if (provider.matches && !provider.matches(v.connection))
    throw Error('Storage changed. Reopen this vault before syncing.')
  if (v.migration) return
  return v.connection
}

export async function pauseSync(db: Library, vault: string, provider: Provider, paused: boolean) {
  return db.transaction('rw', db.vaults, db.statuses, async () => {
    if (!(await binding(db, vault, provider))) throw Error('Review the storage transfer first.')
    const previous = await db.statuses.get(vault)
    await db.statuses.put({
      ...previous,
      vault,
      attempt: undefined,
      cursor: previous?.attempt ? undefined : previous?.cursor,
      paused,
      state: paused ? 'paused' : 'idle',
      problem: undefined,
      warning: undefined,
      proposed: undefined,
      retry: undefined,
    })
  })
}

export class SyncAttempt {
  private readonly db: Library
  private readonly vault: string
  private readonly token = id()
  readonly status?: SyncStatus
  readonly connection: Connection
  private constructor(db: Library, vault: string, connection: Connection, status?: SyncStatus) {
    this.db = db
    this.vault = vault
    this.connection = connection
    this.status = status
  }
  static begin(db: Library, vault: string, provider: Provider, options: Run) {
    return db.transaction(options.dry ? 'r' : 'rw', db.statuses, db.vaults, async () => {
      const connection = await binding(db, vault, provider)
      if (!connection) return
      const previous = await db.statuses.get(vault)
      if (
        !options.dry &&
        !options.approve &&
        !options.manual &&
        (previous?.paused || (previous?.retry && previous.retry > Date.now()))
      )
        return
      // A crash or an interrupted operation may have reached the primary.
      // Reconcile from a complete listing the next time we take ownership.
      const status = previous?.attempt ? { ...previous, cursor: undefined } : previous
      const attempt = new SyncAttempt(db, vault, connection, status)
      if (!options.dry)
        await db.statuses.put({
          ...status,
          vault,
          attempt: attempt.token,
          state: 'syncing',
          problem: undefined,
        })
      return attempt
    })
  }
  private async current() {
    const status = await this.db.statuses.get(this.vault)
    if (status?.attempt !== this.token) throw new Superseded()
    return status
  }
  async check(file?: Entry) {
    await this.current()
    if (file && (await this.db.files.get(file.id))?.rev !== file.rev) throw new StaleWrite()
  }
  // Pair the ownership check and publication in the same IndexedDB transaction.
  async commit<T>(save: () => Promise<T>) {
    return this.db.transaction('rw', this.db.tables, async () => {
      await this.current()
      return save()
    })
  }
  async state(patch: Partial<SyncStatus>, event?: [string, string]) {
    const { db, vault } = this
    await db.transaction('rw', db.statuses, db.events, async () => {
      const status = await this.current()
      await db.statuses.put({
        ...status,
        ...patch,
        vault,
        attempt: patch.state ? undefined : this.token,
      })
      if (event) await db.log(vault, ...event)
    })
  }
}
