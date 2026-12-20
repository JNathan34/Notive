import { hostedWeb, StorageStatus } from './hosted-services.tsx'
import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import {
  ArrowRight,
  Cloud,
  Download,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import type { Health } from '../../packages/providers/index.ts'
import { db } from '../../packages/storage/db.ts'
import { planOffThread } from './planner.ts'
import { SyncEngine, type TransferProgress } from '../../packages/sync/engine.ts'
import { Resolution } from './Resolution.tsx'
import type { Plan } from '../../packages/sync/plan.ts'
import { AttachmentPolicy, OfflineFiles } from './Offline.tsx'
import type { Conflict, Entry, Remote, Vault } from '../../packages/types/index.ts'
import { Danger, Modal } from '../../packages/ui/controls.tsx'
import { errorText } from '../../packages/core/bytes.ts'
import { useData } from './hooks.ts'
import { providerNames } from './Connect.tsx'
import { ServerPanel } from './ServerPanel.tsx'
import { accountTransport, json } from '../../packages/providers/http.ts'
import { releaseNative, isNativeRoot, onDesktop } from '../../packages/providers/native.ts'
import { provider } from './capabilities.ts'
import { RevisionDiff } from './FileActions.tsx'
import { CopyTo } from './Transfer.tsx'
export function useSync(v: Vault, pending: number, error: (msg: string) => void) {
  const c = v.connection
  const engine = useMemo(
    () => (c ? new SyncEngine(db, v.id, provider(c), planOffThread) : undefined),
    [v.id, c?.provider, c?.origin, c?.root, c?.account, c?.linkId],
  )
  const localFolder = c?.provider === 'directory'
  const [network, change] = useState(navigator.onLine)
  const online = localFolder || network
  const [plan, review] = useState<Plan>()
  const [busy, setBusy] = useState(false)
  const [progress, report] = useState<TransferProgress>()
  const [stopping, stop] = useState(false)
  const active = useRef<AbortController | null>(null)
  const cancel = () => {
    if (active.current) {
      stop(true)
      active.current.abort()
    }
  }
  const run = useCallback(
    async (manual = false, dry = false, approve?: string) => {
      if (!engine || (!localFolder && !navigator.onLine) || (!manual && document.hidden)) return
      if (active.current || document.documentElement.dataset.installingUpdate) return
      const ctl = new AbortController()
      active.current = ctl
      setBusy(true)
      stop(false)
      report(undefined)
      let last = 0
      try {
        const result = await engine.run({
          manual,
          dry,
          approve,
          signal: ctl.signal,
          progress: (state) => {
            if (!state.done || state.done === state.total || performance.now() - last > 120) {
              last = performance.now()
              report(state)
            }
          },
        })
        if (
          result &&
          (dry || (result.warning && !approve) || (approve && approve !== result.fingerprint))
        )
          review(result)
        else if (result) review(undefined)
      } catch (e) {
        if (manual && !ctl.signal.aborted) error(errorText(e))
      } finally {
        active.current = null
        report(undefined)
        stop(false)
        setBusy(false)
      }
    },
    [engine, error, localFolder],
  )
  useEffect(() => {
    if (!engine) return
    const on = () => {
      change(navigator.onLine)
      if (localFolder || navigator.onLine) void run()
    }
    const off = () => change(false)
    window.addEventListener('online', on)
    window.addEventListener('notive-resume', on)
    window.addEventListener('offline', off)
    document.addEventListener('visibilitychange', on)
    const periodic = setInterval(
      () => {
        void run()
      },
      localFolder ? 300000 : 90000,
    )
    void run()
    return () => {
      clearInterval(periodic)
      window.removeEventListener('online', on)
      window.removeEventListener('notive-resume', on)
      window.removeEventListener('offline', off)
      document.removeEventListener('visibilitychange', on)
    }
  }, [engine, run, localFolder])
  const status = useData(() => db.statuses.get(v.id), [v.id], error)
  useEffect(() => {
    if (!online || !engine || status?.paused || (!pending && !status?.retry)) return
    const timer = setTimeout(
      () => {
        void run()
      },
      Math.max(1200, (status?.retry ?? 0) - Date.now() + 20),
    )
    return () => clearTimeout(timer)
  }, [engine, online, status?.retry, status?.paused, pending, run])
  return { engine, online, run, plan, review, busy, status, progress, cancel, stopping }
}
type State = ReturnType<typeof useSync>
function Proposal({ plan }: { plan: Plan }) {
  const [chosen, select] = useState(0),
    [filter, setFilter] = useState('')
  const matches = useMemo(
    () =>
      plan.summary
        .map((label, index) => ({ label, index }))
        .filter((item) => !filter || item.label.toLowerCase().includes(filter.toLowerCase())),
    [plan, filter],
  )
  const index = matches[chosen]?.index ?? matches[0]?.index
  const job = plan.jobs[index]
  const { file, base, remote } = job ?? {}
  return (
    <>
      {plan.summary.length > 10 && (
        <input
          type="search"
          aria-label="Filter proposed changes"
          placeholder="Filter by path or action"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            select(0)
          }}
        />
      )}
      {!job ? (
        <small>{filter ? 'No matching changes.' : 'No changes detected.'}</small>
      ) : (
        <>
          <div className="reviewRows" role="group" aria-label="Proposed operations">
            {matches.slice(Math.max(0, chosen - 25), Math.max(0, chosen - 25) + 100).map((m, i) => (
              <button
                key={m.index}
                className="plain"
                aria-pressed={index === m.index}
                onClick={() => select(Math.max(0, chosen - 25) + i)}
              >
                {m.label}
              </button>
            ))}
          </div>
          {matches.length > 1 && (
            <div className="row">
              <button className="plain" disabled={chosen <= 0} onClick={() => select(chosen - 1)}>
                Previous
              </button>
              <small>
                {chosen + 1} / {matches.length}
              </small>
              <button
                className="plain"
                disabled={chosen >= matches.length - 1}
                onClick={() => select(chosen + 1)}
              >
                Next
              </button>
            </div>
          )}
          {file &&
            base?.text !== undefined &&
            remote?.rev === base.remote.rev &&
            base.text !== file.text &&
            !file.deleted && (
              <>
                <small>Changes since the last sync · {file.path}</small>
                <RevisionDiff a={base.text} b={file.text} />
              </>
            )}
          {file && remote && remote.rev !== base?.remote.rev && (
            <p>
              The stored version changed. Sync will compare it with this device’s copy and flag
              conflicting edits.
            </p>
          )}
          {file && job.kind === 'missing' && !file.deleted && (
            <p>
              Missing from storage. Notive will keep pending edits for review and send unchanged local
              copies to Trash. Online-only files have no local backup.
            </p>
          )}
        </>
      )}
    </>
  )
}
interface ViewProps {
  files: Entry[]
  vaults: Vault[]
  flush: () => Promise<void>
  select: (v: Vault) => void
  v: Vault
  state: State
  backup: () => void
  connect: (k: Remote, initial?: string) => void
  error: (msg: string) => void
  pending: number
}
export function SyncView({
  files,
  v,
  vaults,
  flush,
  select,
  state,
  backup,
  connect,
  error,
  pending,
}: ViewProps) {
  const { engine, status, online, plan, review, busy, run } = state
  const [chosen, set] = useState<Conflict>(),
    [disconnect, confirm] = useState(false),
    [forget, setForget] = useState(true),
    [detaching, waitForDetach] = useState(false),
    [disconnectError, detachFailed] = useState(''),
    [health, check] = useState<Health>()
  const conflicts =
    useData(() => db.conflicts.where('vault').equals(v.id).toArray(), [v.id], error) ?? []
  const events = useData(
    () =>
      db.events.where('[vault+at]').between([v.id, 0], [v.id, Infinity]).reverse().limit(30).toArray(),
    [v.id],
    error,
  )
  const c = v.connection
  const deferred = files.filter((f) => f.deferred && !f.deleted)
  const latest = conflicts.find((c) => c.id === chosen?.id)
  const guard = (p: Promise<unknown>) => p.catch((e) => error(errorText(e)))
  const ended = async () => {
    if (!c) return
    for (const vault of await db.vaults.toArray()) {
      if (vault.connection?.origin !== c.origin) continue
      await db.statuses.put({
        vault: vault.id,
        paused: true,
        state: 'auth',
        problem: 'Authentication required',
      })
    }
  }
  const detach = async () => {
    if (!c || detaching) return
    waitForDetach(true)
    detachFailed('')
    try {
      await flush()
      if (pending || conflicts.length) throw Error('Resolve pending changes before disconnecting.')
      await engine?.pause(true)
      await db.checkDetach(v.id, c)
      const shared = (await db.vaults.toArray()).some(
        (x) =>
          x.id !== v.id &&
          x.connection?.provider === c.provider &&
          x.connection.origin === c.origin &&
          x.connection.account === c.account,
      )
      if (forget && !shared && c.provider !== 'server' && c.provider !== 'directory') {
        const result = await json<{ ok: boolean; signedOut?: boolean }>(
          c.origin,
          '/cloud/' + c.provider + '/disconnect',
          {},
          accountTransport(c.provider, c.account, undefined, c.linkId),
        )
        if (!result.ok) throw Error('The server did not confirm credential removal.')
        if (result.signedOut) await ended()
      }
      await db.detach(v.id, c)
      if (c.provider === 'directory' && isNativeRoot(c.root)) await releaseNative(c.root)
      confirm(false)
    } catch (e) {
      detachFailed(errorText(e) + ' Your files are still on this device. Check sync before retrying.')
    } finally {
      waitForDetach(false)
    }
  }
  return (
    <section className="page narrow">
      <div className="pageTitle">
        <h1>Sync activity</h1>
        <button className="secondary" onClick={backup}>
          <Download />
          Export vault
        </button>
      </div>
      <h2 className="sectionTitle">
        {c && c.provider !== 'directory' ? <Cloud /> : <HardDrive />}
        {c ? providerNames[c.provider] : 'Local vault'}
      </h2>
      {!c ? (
        <>
          <p>
            Your notes live on this device. Export a verified ZIP to keep a backup or transfer them to
            another device.
          </p>
          {onDesktop() ? (
            <p>Use Add vault and choose a folder on this device to sync Markdown files.</p>
          ) : null}
          <>
            <p>
              To connect a separate vault, choose a storage location. Your existing vault stays local.
            </p>
            <div className="menu">
              {(Object.keys(providerNames).filter((k) => k !== 'directory') as Remote[]).map((k) => (
                <button
                  key={k}
                  onClick={() => connect(k)}
                  aria-label={providerNames[k]}
                  aria-describedby={hostedWeb() && k !== 'server' ? 'storage-status-' + k : undefined}
                >
                  <ArrowRight />
                  {providerNames[k]}
                  <StorageStatus kind={k} />
                </button>
              ))}
            </div>
          </>
        </>
      ) : (
        engine && (
          <>
            <p>
              {c.provider === 'server' ? new URL(c.origin).host : c.account} ·{' '}
              {online
                ? busy
                  ? 'Synchronising'
                  : status?.paused
                    ? 'Paused'
                    : (status?.problem ?? (pending ? 'Changes pending' : 'Connected'))
                : 'Offline'}
              <br />
              {pending} pending {pending === 1 ? 'operation' : 'operations'} · Last successful sync{' '}
              {status?.last ? new Date(status.last).toLocaleString() : 'not yet completed'}
            </p>
            {busy && !state.progress && c.provider === 'directory' && (
              <div role="status" className="row wrap notice">
                <span className="grow">Checking folder contents…</span>
                <button className="secondary" disabled={state.stopping} onClick={state.cancel}>
                  {state.stopping ? 'Stopping…' : 'Stop sync'}
                </button>
              </div>
            )}
            {busy && state.progress && (
              <div className="notice transfer" role="group" aria-label="File transfer">
                <strong>
                  {state.progress.phase === 'upload'
                    ? 'Uploading'
                    : state.progress.phase === 'verify'
                      ? 'Verifying'
                      : 'Downloading'}{' '}
                  · {state.progress.path}
                </strong>
                <progress
                  aria-label="Transfer progress"
                  max={state.progress.total}
                  value={state.progress.done}
                />
                <div className="row wrap">
                  <small className="grow">
                    {(state.progress.done / 1048576).toFixed(1)} of{' '}
                    {(state.progress.total / 1048576).toFixed(1)} MiB
                    {state.progress.phase === 'upload' && state.progress.done === state.progress.total
                      ? ' · Waiting for storage'
                      : ''}
                  </small>
                  <button className="secondary" disabled={state.stopping} onClick={state.cancel}>
                    {state.stopping ? 'Stopping…' : 'Cancel transfer'}
                  </button>
                </div>
                <small>
                  Stopping keeps local edits. A write already accepted by storage can still finish.
                </small>
              </div>
            )}
            {status?.problem && !status.warning && (
              <p className="warning">
                {status.problem}
                {status.retry
                  ? ' · Next retry after ' + new Date(status.retry).toLocaleTimeString()
                  : ''}
              </p>
            )}
            {status?.warning && !plan?.warning && (
              <div className="warning">
                <ShieldAlert />
                {status.warning} Run a preview to review the exact changes.
              </div>
            )}
            <div className="row wrap">
              <button
                className="primary"
                disabled={busy || !online || status?.paused}
                onClick={() => run(true)}
              >
                <RefreshCw />
                Sync now
              </button>
              <button className="secondary" disabled={busy || !online} onClick={() => run(true, true)}>
                Preview changes
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  guard(
                    engine.pause(!status?.paused).then(() => (status?.paused ? run(true) : undefined)),
                  )
                }
              >
                {status?.paused ? <Play /> : <Pause />}
                {status?.paused ? 'Resume' : 'Pause'}
              </button>
              <button
                className="secondary"
                disabled={!online}
                onClick={() => guard(engine.provider.health().then(check))}
              >
                Test connection
              </button>
              {status?.state === 'auth' &&
                (c.provider === 'directory' ? (
                  <button
                    className="secondary"
                    onClick={() =>
                      guard(
                        (async () => {
                          const p = provider(c)
                          if ('allow' in p) await p.allow()
                          await engine.pause(false)
                          await run(true)
                        })(),
                      )
                    }
                  >
                    Grant folder access
                  </button>
                ) : (
                  <button
                    className="secondary"
                    onClick={() => {
                      if (c.provider !== 'directory') connect(c.provider, c.origin)
                    }}
                  >
                    Reconnect
                  </button>
                ))}
            </div>
            {health && (
              <p className="notice">
                Connected ·{' '}
                {health.capabilities.changes === 'cursor' ? 'Incremental tracking' : 'Folder scans'} ·{' '}
                {health.capabilities.conditional === 'revision'
                  ? 'Revision checks'
                  : 'Preflight checks'}
                {health.free !== undefined
                  ? ' · ' + Math.floor(health.free / 1048576) + ' MiB free'
                  : ''}
              </p>
            )}
            {plan && (
              <section className="stack">
                <h2 className="sectionTitle">
                  {plan.jobs.length} proposed {plan.jobs.length === 1 ? 'change' : 'changes'}
                </h2>
                {plan.warning && (
                  <p className="warning">
                    {plan.warning} Take a backup now. Approval applies only to this exact plan.
                  </p>
                )}
                <Proposal plan={plan} key={plan.fingerprint} />
                <div className="row">
                  <button className="plain" onClick={() => review(undefined)}>
                    Dismiss
                  </button>
                  {plan.warning && (
                    <button
                      className="destructive"
                      disabled={busy || !online}
                      onClick={() => run(true, false, plan.fingerprint)}
                    >
                      Approve{' '}
                      {plan.jobs.length === 1
                        ? 'reviewed change'
                        : 'all ' + plan.jobs.length + ' changes'}
                    </button>
                  )}
                </div>
              </section>
            )}
            {conflicts.length > 0 && (
              <>
                <h2 className="sectionTitle">Conflicts</h2>
                <div className="menu">
                  {conflicts.map((cf) => (
                    <button key={cf.id} onClick={() => set(cf)}>
                      <ShieldAlert />
                      {cf.local.path}
                    </button>
                  ))}
                </div>
              </>
            )}
            {chosen && (
              <Resolution
                c={chosen}
                stale={latest?.time !== chosen.time || latest?.local.rev !== chosen.local.rev}
                key={chosen.id}
                close={() => set(undefined)}
                resolve={async (type, text) => {
                  await engine.resolve(chosen, type, text)
                  await run(true)
                }}
              />
            )}
            <h2 className="sectionTitle">Attachments</h2>
            <AttachmentPolicy
              value={v.attachmentMode}
              choose={(attachmentMode) => guard(db.configure(v.id, { attachmentMode }))}
            />
            <small>
              Changing this setting affects newly discovered files. Existing downloads stay on this
              device.
            </small>
            <OfflineFiles files={deferred} />
            {c.provider === 'directory' ? (
              <p>
                Notive checks this folder on resume. Manual sync and previews check file contents even
                if timestamps match. Close other editors before approving changes. Recovery files are
                saved under .vault/recovery inside the folder.
              </p>
            ) : (
              <ServerPanel
                key={v.id}
                c={c}
                ended={ended}
                active={online && !busy && status?.state !== 'auth'}
                logout={async () => {
                  await json(c.origin, '/auth/logout', {})
                  await ended()
                }}
              />
            )}
            <h2 className="sectionTitle">Recent activity</h2>
            {events?.map((ev) => (
              <div className="setting" key={ev.id}>
                <span>{ev.detail}</span>
                <small>{new Date(ev.at).toLocaleString()}</small>
              </div>
            ))}
            <p className="muted">
              Sync runs while the app is active and resumes when you reopen it. Your device may suspend
              background work.
            </p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setForget(true)
                detachFailed('')
                confirm(true)
              }}
            >
              Disconnect storage
            </button>
            {disconnect && (
              <Modal title="Disconnect storage" close={() => !detaching && confirm(false)}>
                {deferred.length ? (
                  <p className="warning">Save online-only attachments offline before disconnecting.</p>
                ) : pending || conflicts.length ? (
                  <p className="warning">
                    This vault has unsynced changes. Sync or resolve conflicts first. Export a verified
                    backup before changing accounts.
                  </p>
                ) : (
                  <>
                    <p>The working copy becomes a local vault. Original files stay in place.</p>
                    {c.provider !== 'server' && c.provider !== 'directory' && (
                      <>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={forget}
                            disabled={detaching}
                            onChange={(e) => setForget(e.target.checked)}
                          />
                          Remove saved provider access from the server if no other vault on this device
                          uses it
                        </label>
                        {forget ? (
                          <p>
                            Removing access stops matching backup jobs. If this is your only sign-in,
                            all sessions end. A hashed account identifier lets you recover your server
                            vaults by signing back in with the same provider account. Revoke consent
                            separately at the provider.
                          </p>
                        ) : (
                          <p>
                            Only this working copy will disconnect. The server keeps provider access for
                            other devices and backups.
                          </p>
                        )}
                      </>
                    )}
                    <Danger message={disconnectError} />
                    <button className="destructive" disabled={detaching} onClick={() => void detach()}>
                      {detaching ? 'Disconnecting…' : 'Disconnect and keep local files'}
                    </button>
                  </>
                )}
              </Modal>
            )}
          </>
        )
      )}
      <CopyTo v={v} select={select} vaults={vaults} flush={flush} />
    </section>
  )
}
