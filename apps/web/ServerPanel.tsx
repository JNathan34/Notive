import { useCallback, useEffect, useState } from 'react'
import { Download, History, RefreshCw, Database, LogOut } from 'lucide-react'
import { errorText, sha } from '../../packages/core/bytes.ts'
import { AccountPanel } from './AccountPanel.tsx'
import { CloudCopies } from './CloudCopies.tsx'
import { api, json } from '../../packages/providers/http.ts'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import type { Connection } from '../../packages/types/index.ts'

export interface Backup {
  id: string
  hash: string
  size: number
  created: number
}
interface Summary {
  items: Backup[]
  nextOffset: number | null
  status?: { time: number; ok: number }
}
interface ServerInfo {
  version: string
  uptime: number
  rss: number
  backupFailures: number
  availableProviders: string[]
}
const when = (at: number) => new Date(at).toLocaleString()

export function ServerPanel({
  c,
  active,
  logout,
  ended,
}: {
  c: Connection
  active: boolean
  logout: () => Promise<void>
  ended: () => Promise<void>
}) {
  const [error, fail] = useState(''),
    [message, say] = useState(''),
    [working, wait] = useState(false)
  const [page, show] = useState(0),
    [data, set] = useState<Summary>(),
    [info, details] = useState<ServerInfo>()
  const [copy, select] = useState<Backup>(),
    [name, rename] = useState(''),
    [signOut, confirm] = useState(false)
  const root = '/vaults/' + encodeURIComponent(c.root) + '/backups'
  const refresh = useCallback(async () => {
    // The storage broker exposes provider health, not Node server diagnostics.
    if (c.provider !== 'server') return
    const status = await json<ServerInfo>(c.origin, '/status')
    details(status)
    set(await json<Summary>(c.origin, root + '?limit=10&offset=' + page))
  }, [c.origin, c.provider, root, page])
  const run = async (fn: () => Promise<void>) => {
    if (working) return
    wait(true)
    fail('')
    say('')
    try {
      await fn()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (active)
      void refresh()
        .then(() => fail(''))
        .catch((e) => fail(errorText(e)))
  }, [refresh, active])
  async function save() {
    await api(c.origin, root, { method: 'POST', body: '{}', signal: AbortSignal.timeout(300000) })
    show(0)
    await refresh()
    say('A verified ZIP is stored in the server backup volume.')
  }
  async function get(b: Backup) {
    const res = await api(c.origin, root + '/' + b.id, { signal: AbortSignal.timeout(120000) })
    const body = await res.blob()
    if (body.size !== b.size || (await sha(body)) !== b.hash)
      throw Error('The downloaded ZIP did not match its checksum. Retry the download.')
    const { download } = await import('../../packages/storage/archive.ts')
    await download(body, 'notive-backup-' + new Date(b.created).toISOString().slice(0, 10) + '.zip')
    say('Checksum verified. Keep a copy off the server.')
  }
  const restore = async () => {
    if (!copy) return
    const next = (await (
      await api(c.origin, root + '/' + copy.id + '/restore', {
        method: 'POST',
        body: JSON.stringify({ name }),
        signal: AbortSignal.timeout(300000),
      })
    ).json()) as { name: string }
    select(undefined)
    say(
      'Created “' +
        next.name +
        '”. Choose Add vault and connect to this server to open it. The original is unchanged.',
    )
  }
  return (
    <>
      {c.provider === 'server' && (
        <>
          <h2 className="sectionTitle">
            <Database />
            Server backups
          </h2>
          <p>
            Snapshots contain files already on the server. Sync pending edits first. Restore always
            creates a separate vault.
          </p>
          {data?.status?.ok === 0 && (
            <p role="alert" className="warning">
              The latest server backup failed at {when(data.status.time)}. Check storage and file sizes.
            </p>
          )}
          <div className="row wrap">
            <button className="secondary" disabled={!active || working} onClick={() => run(save)}>
              Back up server files
            </button>
            <button className="secondary" disabled={!active || working} onClick={() => run(refresh)}>
              <RefreshCw />
              Refresh
            </button>
          </div>
          {data?.items.map((b) => (
            <div className="setting row wrap" key={b.id}>
              <div className="grow">
                <strong>{when(b.created)}</strong>
                <br />
                <small>{Math.ceil(b.size / 1024)} KiB</small>
              </div>
              <button
                className="secondary"
                disabled={!active || working}
                onClick={() => run(() => get(b))}
              >
                <Download />
                Download
              </button>
              <button
                className="secondary"
                disabled={!active || working}
                onClick={() => {
                  select(b)
                  rename('Restored ' + new Date(b.created).toISOString().slice(0, 10))
                }}
              >
                <History />
                Restore
              </button>
            </div>
          ))}
          {data?.items.length === 0 && <p>No snapshots on this page.</p>}
          <div className="row">
            {page > 0 && (
              <button className="plain" onClick={() => show(Math.max(0, page - 10))}>
                Newer backups
              </button>
            )}
            {data?.nextOffset && (
              <button className="plain" onClick={() => show(data.nextOffset!)}>
                Older backups
              </button>
            )}
          </div>
          {!!info?.availableProviders?.length && (
            <CloudCopies
              origin={c.origin}
              root={root}
              active={active && !working}
              items={data?.items}
            />
          )}
          {copy && (
            <Modal title="Restore a backup" close={() => !working && select(undefined)}>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(restore)
                }}
              >
                <p>
                  The server will verify the archive from {when(copy.created)}, extract each file and
                  check it before creating a new vault.
                </p>
                <label className="field">
                  Name for the restored vault
                  <input data-focus value={name} onChange={(e) => rename(e.target.value)} required />
                </label>
                <Danger message={error} />
                <div className="actions">
                  <button
                    type="button"
                    className="plain"
                    disabled={working}
                    onClick={() => select(undefined)}
                  >
                    Cancel
                  </button>
                  <button className="primary" disabled={working}>
                    Restore as new vault
                  </button>
                </div>
              </form>
            </Modal>
          )}
        </>
      )}
      <h2 className="sectionTitle">Connection details</h2>
      <p className="muted">
        {c.origin}
        {c.provider === 'server' && info && (
          <>
            {' '}
            · v{info.version}
            <br />
            Server memory {Math.round(info.rss / 1048576)} MiB · Up {Math.round(info.uptime / 60)} min ·{' '}
            {info.backupFailures} vaults with failed backups
          </>
        )}
      </p>
      {working && <p role="status">Working…</p>}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      <Danger message={error} />
      <AccountPanel c={c} active={active && !working} ended={ended} />
      <button className="secondary" disabled={!active || working} onClick={() => confirm(true)}>
        <LogOut />
        Sign out on this device
      </button>
      {signOut && (
        <Modal title="End the server session?" close={() => !working && confirm(false)}>
          <p>
            All vaults using this session will require sign-in. Local working copies remain readable in
            this browser. Signing out does not erase them.
          </p>
          <Danger message={error} />
          <div className="actions">
            <button className="plain" disabled={working} onClick={() => confirm(false)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={working}
              onClick={() =>
                run(async () => {
                  await logout()
                  confirm(false)
                  say('Signed out. Reconnect to resume synchronisation.')
                })
              }
            >
              Sign out
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
