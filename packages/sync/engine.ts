import { id, decode, sha, kindOf, errorText } from '../core/bytes.ts'
import { Library, change, created, StaleWrite, type RevisionWrite, makeEntry } from '../storage/db.ts'
import {
  type Listing,
  type Provider,
  type Capabilities,
  type TransferControl,
  verifiedRead,
  isAuthError,
} from '../providers/index.ts'
import { RequestError } from '../providers/http.ts'
import { SyncAttempt, Superseded, pauseSync } from './attempt.ts'
import type { Entry, RemoteFile, Ancestor, Conflict } from '../types/index.ts'
import { leaf } from '../security/paths.ts'
import { mergeText, retryDelay } from './merge.ts'
import { planSync, type Plan, type Job } from './plan.ts'

export interface TransferProgress {
  phase: 'upload' | 'download' | 'verify'
  path: string
  done: number
  total: number
}
export interface Run {
  progress?: (status: TransferProgress) => void
  dry?: boolean
  approve?: string
  manual?: boolean
  signal?: AbortSignal
}
type Incoming = { blob: Blob; hash: string; text?: string }
function transfer(
  options: Run,
  path: string,
  phase: TransferProgress['phase'],
  size: number,
): TransferControl {
  const { signal } = options
  signal?.throwIfAborted()
  if (size < 256 * 1024 || !options.progress) return { signal }
  const progress = (done: number, total: number) => options.progress?.({ path, phase, done, total })
  progress(0, size)
  return { signal, progress }
}
async function getContent(p: Provider, r: RemoteFile, options: Run = {}): Promise<Incoming> {
  const { blob, hash } = await verifiedRead(p, r, transfer(options, r.path, 'download', r.size))
  return {
    blob,
    hash,
    text: kindOf(r.path) === 'asset' ? undefined : decode(new Uint8Array(await blob.arrayBuffer())),
  }
}
function nonAtomic(job: Job, capabilities: Capabilities, dirty: Set<string>) {
  const { remote, file, base, kind } = job
  if (!file || !remote || !base || !dirty.has(file.id)) return false
  if (kind === 'delete') return capabilities.conditional === 'preflight'
  if (file.deleted) return false
  const changed = file.kind === 'asset' ? base.blob !== file.blob : base.text !== file.text
  return (
    (changed && capabilities.conditional === 'preflight') ||
    (file.path !== base.remote.path && capabilities.move === 'preflight')
  )
}
const running = new Set<string>()
export class SyncEngine {
  db: Library
  vault: string
  provider: Provider
  planner: typeof planSync
  constructor(db: Library, vault: string, provider: Provider, planner = planSync) {
    this.db = db
    this.vault = vault
    this.provider = provider
    this.planner = planner
  }
  async pause(paused = true) {
    await pauseSync(this.db, this.vault, this.provider, paused)
  }
  async run(options: Run = {}): Promise<Plan | undefined> {
    const key = 'folio-sync:' + this.db.name + ':' + this.vault
    if (running.has(key)) return
    running.add(key)
    try {
      if (globalThis.navigator?.locks)
        return await navigator.locks.request(key, { ifAvailable: true }, async (lock) =>
          lock ? await this.perform(options) : undefined,
        )
      return await this.perform(options)
    } catch (e) {
      if (!(e instanceof Superseded)) throw e
      return
    } finally {
      running.delete(key)
    }
  }
  private async perform(options: Run): Promise<Plan | undefined> {
    const { db, vault, provider } = this
    const attempt = await SyncAttempt.begin(db, vault, provider, options)
    if (!attempt) return
    const { status, connection } = attempt
    try {
      options.signal?.throwIfAborted()
      const health = await provider.health()
      if (health.account !== connection.account)
        throw new RequestError(403, 'Reconnect the original account for this vault.')
      const { files, bases, pending, conflicts } = await db.transaction(
        'r',
        [db.files, db.bases, db.dirty, db.conflicts],
        async () => ({
          files: await db.entries(vault),
          bases: await db.bases.where('vault').equals(vault).toArray(),
          pending: await db.dirty.where('vault').equals(vault).primaryKeys(),
          conflicts: await db.conflicts.where('vault').equals(vault).primaryKeys(),
        }),
      )
      let listing: Listing
      const cursor = conflicts.length ? undefined : status?.cursor
      const scan = {
        signal: options.signal,
        verifyContents: !!(options.manual || options.dry || options.approve),
      }
      try {
        listing = await provider.list(cursor, scan)
      } catch (e) {
        if (!(cursor && e instanceof RequestError && e.status === 410)) throw e
        listing = await provider.list(undefined, scan)
      }
      if (listing.incremental && !cursor)
        throw Error('Initial listing was incomplete. Retry a full scan.')
      // A late tombstone can refer to a file that has already been restored. Re-enumerate
      // before applying any deletion inferred from a change feed to the local replica.
      if (listing.incremental && listing.removed?.length) {
        await attempt.check()
        if (!listing.complete) throw Error('The change feed is incomplete. Retry a full scan.')
        listing = await provider.list(undefined, { ...scan, verifyContents: true })
        if (listing.incremental) throw Error('A complete listing is required to confirm removals.')
      }
      const dirty = new Set(pending)
      const plan = await this.planner(files, bases, dirty, listing, status?.seenFolders)
      const guarded = new Set(plan.jobs.filter((j) => nonAtomic(j, health.capabilities, dirty)))
      if (guarded.size) {
        plan.warning = [
          plan.warning,
          'Close other editors before approving. Notive checks each file again and saves a recovery copy. An outside edit during the final save could still be lost.',
        ]
          .filter(Boolean)
          .join(' ')
        plan.fingerprint = await sha(
          plan.fingerprint +
            JSON.stringify([health.capabilities, [...guarded].map((j) => j.file?.rev).sort()]),
        )
      }
      options.signal?.throwIfAborted()
      if (options.dry) return plan
      if (plan.warning && plan.fingerprint !== options.approve) {
        await attempt.state({
          state: 'paused',
          paused: true,
          warning: plan.warning,
          proposed: plan.summary.slice(0, 100),
          problem: 'Review required',
        })
        return plan
      }
      if (options.approve && options.approve !== plan.fingerprint)
        throw Error('Files changed while under review. Run another preview.')
      if (status?.paused && !options.approve) throw Error('Resume syncing first.')
      await attempt.state({ paused: false, warning: undefined, proposed: undefined })
      const blocked = new Set(conflicts)
      const pulls: RemoteFile[] = []
      let batchBytes = 0
      for (const job of plan.jobs) {
        options.signal?.throwIfAborted()
        await attempt.check()
        if (job.kind === 'downloadFolder') {
          await attempt.commit(async () => {
            if (!(await db.find(vault, job.directory!)))
              await db.commit(
                vault,
                [created(vault, { path: job.directory!, kind: 'folder' })],
                'Download folder',
                'remote',
              )
          })
          continue
        }
        if (job.kind === 'mkdir' || job.kind === 'keepFolder') {
          if (job.kind === 'mkdir') {
            if (!provider.folder) throw Error('This provider cannot create empty folders.')
            await attempt.check(job.file)
            await provider.folder(job.file!.path)
          }
          await this.accept(attempt, job)
          continue
        }
        if (job.kind === 'pull') {
          pulls.push(job.remote!)
          batchBytes += job.remote!.size
          if (pulls.length >= 250 || batchBytes >= 12 * 1024 * 1024) {
            await this.pull(attempt, pulls.splice(0), options)
            batchBytes = 0
          }
          continue
        }
        if (job.file && blocked.has(job.file.id)) continue
        if (guarded.has(job)) await this.protect(attempt, job, options)
        options.signal?.throwIfAborted()
        await this.apply(attempt, job, options)
      }
      if (pulls.length) await this.pull(attempt, pulls, options)
      options.signal?.throwIfAborted()
      await attempt.check()
      const total = await db.conflicts.where('vault').equals(vault).count()
      const partial = total > 0
      await attempt.state(
        {
          state: partial ? 'conflict' : 'idle',
          seenFolders: listing.folders ?? status?.seenFolders,
          cursor: partial ? undefined : plan.cursor,
          problem: partial ? 'Resolve conflicting edits' : undefined,
          failures: 0,
          retry: undefined,
          ...(!partial ? { last: Date.now() } : {}),
        },
        plan.jobs.length
          ? [
              partial ? 'conflict' : 'sync',
              plan.jobs.length === 1
                ? '1 operation reviewed'
                : plan.jobs.length + ' operations reviewed',
            ]
          : undefined,
      )
      return plan
    } catch (e) {
      if (e instanceof Superseded) throw e
      if (!options.dry) {
        if (options.signal?.aborted) {
          await attempt.state(
            {
              state: 'paused',
              paused: true,
              problem:
                'Transfer stopped. Resume to check the primary copy and continue pending changes.',
              cursor: undefined,
              retry: undefined,
            },
            ['sync', 'Transfer stopped by user'],
          )
          return
        }
        const auth = isAuthError(e),
          full =
            (e instanceof RequestError && e.status === 507) ||
            (e instanceof Error && e.name === 'QuotaExceededError')
        const failures = (status?.failures ?? 0) + 1
        const transient =
          e instanceof TypeError ||
          e instanceof StaleWrite ||
          (e instanceof RequestError &&
            (e.status === 429 || e.status >= 500 || [409, 410, 412].includes(e.status))) ||
          (e instanceof DOMException && ['TimeoutError', 'AbortError'].includes(e.name))
        const retry = Date.now() + retryDelay(failures, e instanceof RequestError ? e.retryMs : 0)
        const message = errorText(e)
        await attempt.state(
          {
            state: auth ? 'auth' : full ? 'full' : transient ? 'retry' : 'error',
            problem: message,
            failures,
            retry: transient ? retry : undefined,
            paused: auth || full || !transient,
            cursor: undefined,
          },
          [
            'error',
            auth
              ? 'Authentication required'
              : full
                ? 'Storage full'
                : transient
                  ? 'Retry scheduled'
                  : 'Review required',
          ],
        )
      }
      throw e
    }
  }
  private data(file: Entry) {
    return file.blob ? this.db.blob(this.vault, file.blob) : Promise.resolve(new Blob([file.text]))
  }
  private atomic<T>(run: () => Promise<T>) {
    const db = this.db
    return db.transaction('rw', db.tables, run)
  }
  private async accept(
    attempt: SyncAttempt,
    job: Job,
    remote?: RemoteFile,
    payload?: Incoming,
    patch?: RevisionWrite,
  ) {
    const { db, vault } = this
    await attempt.commit(async () => {
      let file = job.file
      if (file) {
        const current = await db.files.get(file.id)
        if (current?.rev !== file.rev || current.vault !== vault) throw new StaleWrite()
      }
      if (patch) file = (await db.commit(vault, [patch], 'Sync snapshot', 'remote'))[0]
      if (!file) return
      await db.dirty.delete(file.id)
      if (remote && payload)
        await db.bases.put({
          id: file.id,
          vault,
          remote,
          hash: payload.hash,
          text: payload.text,
          blob: file.blob,
        })
      else await db.bases.delete(file.id)
    })
  }
  private async conflict(attempt: SyncAttempt, job: Job, message: string, received?: Incoming) {
    const { file, base, remote } = job,
      { db, vault } = this
    if (!file) throw Error(message)
    await attempt.commit(async () => {
      if ((await db.files.get(file.id))?.rev !== file.rev) throw new StaleWrite()
      const c: Conflict = {
        id: file.id,
        vault,
        local: file,
        base,
        remote,
        time: Date.now(),
        message,
        text: received?.text,
      }
      if (received && received.text === undefined) {
        const path = remote!.path,
          last = leaf(path),
          dot = last.lastIndexOf('.')
        const ext = dot > 0 ? last.slice(dot) : ''
        const copy =
          path.slice(0, path.length - ext.length) + ' (remote conflict ' + id().slice(0, 8) + ')' + ext
        await db.commit(
          vault,
          [created(vault, { kind: 'asset', path: copy }, received.blob)],
          'Binary conflict copy',
        )
        const duplicate = id()
        await db.saveBinary(vault, duplicate, received.blob)
        c.blob = duplicate
        c.message += ' A separate copy is saved as ' + copy + '.'
      }
      await db.conflicts.put(c)
    })
  }
  async download(file: Entry, options: TransferControl = {}) {
    const { db, vault, provider } = this
    if (file.vault !== vault || file.deleted || file.kind !== 'asset' || !file.deferred)
      throw Error('Open an online-only attachment from this vault.')
    const v = await db.vault(vault),
      base = await db.bases.get(file.id)
    if (!v.connection || base?.vault !== vault || base.remote.path !== file.path)
      throw Error('Sync the attachment metadata before downloading.')
    if ((await provider.health()).account !== v.connection.account)
      throw Error('Reconnect the original account for this vault.')
    const data = await verifiedRead(provider, base.remote, options)
    options.signal?.throwIfAborted()
    return this.atomic(async () => {
      const current = await db.bases.get(file.id)
      if (
        current?.remote.rev !== base.remote.rev ||
        current.remote.id !== base.remote.id ||
        JSON.stringify((await db.vault(vault)).connection) !== JSON.stringify(v.connection)
      )
        throw new StaleWrite()
      const [stored] = await db.commit(
        vault,
        [change(file, { deferred: undefined }, data.blob)],
        'Download attachment',
        'remote',
      )
      await db.bases.put({ ...base, hash: data.hash, blob: stored.blob })
      return stored
    })
  }
  private async pull(attempt: SyncAttempt, files: RemoteFile[], options: Run) {
    const { signal } = options
    const { db, vault, provider } = this
    const v = await db.vault(vault)
    const read: (Incoming | undefined)[] = []
    for (const file of files) {
      signal?.throwIfAborted()
      await attempt.check()
      const deferred =
        kindOf(file.path) === 'asset' &&
        (v.attachmentMode === 'manual' ||
          (v.attachmentMode === 'large' && file.size >= 8 * 1024 * 1024))
      read.push(deferred ? undefined : await getContent(provider, file, options))
    }
    const changes = files.map((f, i) => {
      const data = read[i]
      return created(
        vault,
        {
          kind: kindOf(f.path),
          path: f.path,
          text: data?.text,
          edited: f.modified,
          deferred: data ? undefined : true,
          size: f.size,
        },
        data?.text === undefined ? data?.blob : undefined,
      )
    })
    await attempt.commit(async () => {
      signal?.throwIfAborted()
      if (
        JSON.stringify((await db.vault(vault)).connection) !== JSON.stringify(v.connection) ||
        (await db.statuses.get(vault))?.paused
      )
        throw new StaleWrite()
      const saved = await db.commit(vault, changes, 'Download', 'remote')
      await db.bases.bulkAdd(
        files.map((remote, i) => ({
          id: saved[i].id,
          vault,
          remote,
          hash: read[i]?.hash ?? remote.hash ?? '',
          text: read[i]?.text,
          blob: saved[i].blob,
        })),
      )
    })
  }
  private async protect(attempt: SyncAttempt, job: Job, options: Run) {
    const { db, vault, provider } = this
    const f = job.file!,
      remote = job.remote!
    const incoming = await getContent(provider, remote, options)
    if (remote.rev === job.base?.remote.rev && incoming.hash !== job.base.hash)
      throw Error(
        'The provider changed content without a new revision. Review the file before proceeding.',
      )
    const key = await sha(JSON.stringify([vault, f.id, remote.id, remote.rev, 'safety']))
    await attempt.commit(async () => {
      if ((await db.files.get(f.id))?.rev !== f.rev) throw new StaleWrite()
      if (await db.history.get(key)) return
      const blob = incoming.text === undefined ? id() : undefined
      if (blob) await db.saveBinary(vault, blob, incoming.blob)
      const entry = makeEntry(vault, {
        id: f.id,
        kind: f.kind,
        path: remote.path,
        text: incoming.text,
        blob,
        edited: remote.modified,
        size: remote.size,
      })
      await db.history.add({
        id: key,
        file: f.id,
        vault,
        time: Date.now(),
        reason: 'Before provider write',
        entry,
      })
    })
  }
  private async apply(attempt: SyncAttempt, job: Job, options: Run) {
    const { provider, db, vault } = this,
      { file, remote, base, kind } = job
    if (!file) throw Error('File state missing.')
    if (remote && file.kind !== kindOf(remote.path))
      throw Error('A remote file changed type. Review the original and restore its extension.')
    if (file.deferred) {
      if (
        !base ||
        file.blob ||
        file.kind !== 'asset' ||
        file.deleted ||
        kind === 'delete' ||
        (await db.dirty.get(file.id))
      )
        throw Error('This online-only file needs review. Download a verified copy first.')
      await attempt.commit(async () => {
        if (remote) {
          const [next] = await db.commit(
            vault,
            [change(file, { path: remote.path, size: remote.size })],
            'Online attachment updated',
            'remote',
          )
          await db.bases.put({ id: next.id, vault, remote, hash: remote.hash ?? '' })
        } else {
          if ((await db.files.get(file.id))?.rev !== file.rev) throw new StaleWrite()
          await db.bases.delete(file.id)
          await db.files.delete(file.id)
          await db.noteChanges(vault)
          await db.log(
            vault,
            'sync',
            'An online-only attachment was removed from primary storage. Check the provider trash for recovery.',
          )
        }
      })
      return
    }
    const local = await this.data(file),
      localHash = await sha(local)
    const op = await sha(file.id + '|' + file.rev + '|' + (base?.remote.rev ?? 'create'))
    if (kind === 'missing') {
      if (!file.deleted && base && (localHash !== base.hash || file.path !== base.remote.path)) {
        await this.conflict(attempt, job, 'The remote file was removed while you edited it.')
        return
      }
      await this.accept(
        attempt,
        job,
        undefined,
        undefined,
        file.deleted ? undefined : change(file, { deleted: Date.now() }),
      )
      return
    }
    if (kind === 'delete') {
      if (!provider.capabilities.recoverable)
        throw Error(
          'The primary does not provide safe trash. Export and review this deletion manually.',
        )
      await attempt.check(file)
      options.signal?.throwIfAborted()
      await provider.trash(remote!, op)
      await this.accept(attempt, job)
      return
    }
    const sameRevision =
      remote && base && remote.rev === base.remote.rev && remote.path === base.remote.path
    const incoming = remote && !sameRevision ? await getContent(provider, remote, options) : undefined
    if (remote && (!base || file.deleted)) {
      if (!file.deleted && incoming?.hash === localHash && remote.path === file.path) {
        await this.accept(attempt, job, remote, incoming)
        return
      }
      await this.conflict(
        attempt,
        job,
        file.deleted
          ? 'Remote changes arrived after this file was trashed.'
          : 'Two different files have the same path.',
        incoming,
      )
      return
    }
    let destination = file.path,
      outgoing: Incoming = { hash: localHash, blob: local, text: file.blob ? undefined : file.text }
    if (remote && base) {
      if (remote.path !== base.remote.path) {
        if (file.path !== base.remote.path && file.path !== remote.path) {
          await this.conflict(attempt, job, 'Two different destinations were chosen.', incoming)
          return
        }
        destination = remote.path
      }
      if (incoming && incoming.hash !== base.hash && incoming.hash !== localHash) {
        if (localHash === base.hash) outgoing = incoming
        else if (file.kind === 'note' && base.text !== undefined && incoming.text !== undefined) {
          const merge = mergeText(base.text, file.text, incoming.text)
          if (merge.text === undefined) {
            await this.conflict(attempt, job, 'Overlapping edits need your review.', incoming)
            return
          }
          outgoing = { text: merge.text, blob: new Blob([merge.text]), hash: await sha(merge.text) }
        } else {
          await this.conflict(attempt, job, 'Both copies changed independently.', incoming)
          return
        }
      }
    }
    const existing = await db.find(vault, destination)
    if (existing && existing.id !== file.id)
      throw Error('The remote destination already exists locally. Rename one of the files.')
    if ((await db.files.get(file.id))?.rev !== file.rev) throw new StaleWrite()
    let result = remote
    if (!result || outgoing.hash !== (incoming?.hash ?? base?.hash)) {
      const path = result?.path ?? destination
      await attempt.check(file)
      result = await provider.write(path, outgoing.blob, result, op, {
        ...transfer(options, path, 'upload', outgoing.blob.size),
        beforeSend: () => attempt.check(file),
      })
      if (result.path !== path)
        throw Error('Provider changed the destination. Review the primary folder.')
      await attempt.check()
      const check = await verifiedRead(
        provider,
        result,
        transfer(options, result.path, 'verify', result.size),
      )
      if (check.hash !== outgoing.hash)
        throw Error('Uploaded file verification failed. The local edit is still queued.')
    }
    if (result.path !== destination) {
      if (provider.capabilities.move === 'unsupported')
        throw Error('This provider cannot safely move files.')
      await attempt.check(file)
      options.signal?.throwIfAborted()
      result = await provider.move(result, destination, op + '-move')
      if (
        result.path !== destination ||
        (await verifiedRead(provider, result, transfer(options, result.path, 'verify', result.size)))
          .hash !== outgoing.hash
      )
        throw Error('Move verification failed. Check the primary folder.')
    }
    const update =
      destination !== file.path || localHash !== outgoing.hash
        ? change(
            file,
            { path: destination, text: outgoing.text ?? '' },
            file.kind === 'asset' ? outgoing.blob : undefined,
          )
        : undefined
    await this.accept(attempt, job, result, outgoing, update)
  }
  async resolve(c: Conflict, decision: 'mine' | 'theirs' | 'merge', text?: string) {
    const { db, vault } = this
    if (c.vault !== vault) throw Error('Conflict belongs to another vault.')
    const remoteData = c.blob ? await db.blob(vault, c.blob) : new Blob([c.text ?? ''])
    const remoteHash = await sha(remoteData)
    if (decision === 'merge' && (text === undefined || c.local.kind !== 'note' || !c.remote))
      throw Error('This conflict requires choosing one version.')
    await this.atomic(async () => {
      const conflict = await db.conflicts.get(c.id),
        file = await db.files.get(c.id)
      if (
        !file ||
        file.vault !== vault ||
        !conflict ||
        conflict.time !== c.time ||
        file.rev !== c.local.rev
      )
        throw new StaleWrite()
      if (c.remote) {
        const remote = c.remote
        const version = makeEntry(vault, {
          id: file.id,
          kind: file.kind,
          path: remote.path,
          text: c.text,
          blob: c.blob,
        })
        await db.history.add({
          id: id(),
          file: file.id,
          vault,
          time: Date.now(),
          reason: 'Remote conflict copy',
          entry: version,
        })
        const base: Ancestor = {
          id: file.id,
          vault,
          remote,
          hash: remoteHash,
          text: c.text,
          blob: c.blob,
        }
        await db.bases.put(base)
      } else await db.bases.delete(file.id)
      if (decision === 'theirs') {
        const patch = c.remote
          ? { text: c.text ?? '', path: c.remote.path, deleted: undefined }
          : { deleted: Date.now() }
        await db.commit(
          vault,
          [change(file, patch, c.blob ? remoteData : undefined)],
          'Resolve with remote',
          'remote',
        )
      } else {
        const patch = decision === 'merge' ? { text: text!, deleted: undefined } : {}
        await db.commit(vault, [change(file, patch)], 'Resolve with local')
      }
      await db.conflicts.delete(c.id)
      await db.log(vault, 'resolution', 'Resolved a conflict using ' + decision)
      const status = await db.statuses.get(vault)
      if (!status?.paused) await db.statuses.put({ vault, state: 'idle', last: status?.last })
    })
  }
}
