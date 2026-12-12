import { useState, useEffect, useCallback } from 'react'
import { CloudUpload, RefreshCw } from 'lucide-react'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import { accountTransport, api, json } from '../../packages/providers/http.ts'
import { errorText } from '../../packages/core/bytes.ts'
import type { Cloud } from '../../packages/types/index.ts'
import type { Backup } from './ServerPanel.tsx'
import { providerNames } from './Connect.tsx'

interface Target {
  provider: Cloud
  account?: string
  enabled: boolean
  folder?: string
  mismatch: boolean
  status?: string
  time?: number
  last?: string
}
interface Props {
  origin: string
  root: string
  active: boolean
  items?: Backup[]
}
interface Action {
  target: Target
  kind: 'automatic' | 'once' | 'unlink'
}

export function CloudCopies({ origin, root, active, items }: Props) {
  const [targets, set] = useState<Target[]>([])
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [message, say] = useState('')
  const [action, confirm] = useState<Action>(),
    [source, select] = useState('')
  const load = useCallback(async () => {
    const result = await json<{ destinations: Target[] }>(origin, root + '/destinations')
    set(result.destinations)
  }, [origin, root])
  useEffect(() => {
    if (active) void load().catch((e) => fail(errorText(e)))
  }, [load, active, items])
  const start = async (fn: () => Promise<void>) => {
    if (busy) return
    wait(true)
    fail('')
    say('')
    try {
      await fn()
      await load()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  const link = async (provider: Cloud) => {
    const info = await json<{ url: string }>(origin, '/cloud/' + provider + '/authorize', {
      purpose: 'backup',
      returnOrigin: location.origin,
      renew: true,
    })
    const url = new URL(info.url)
    const authority = {
      google: 'accounts.google.com',
      dropbox: 'www.dropbox.com',
      onedrive: 'login.microsoftonline.com',
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname !== authority[provider] ||
      url.port ||
      url.username ||
      url.password
    )
      throw Error('Unexpected provider sign-in address.')
    location.assign(url.href)
  }
  const effect = async () => {
    if (!action) return
    const { target: t, kind } = action
    const body = { provider: t.provider, account: t.account }
    if (kind === 'automatic') {
      await json(origin, root + '/destinations', { ...body, enabled: !t.enabled })
      say(
        t.enabled
          ? 'Automatic copies stopped. Existing archives remain in cloud storage.'
          : 'Future server backups will also be copied to this account.',
      )
    } else if (kind === 'once') {
      if (!items?.some((b) => b.id === source)) throw Error('Choose a current server backup.')
      const res = await api(origin, root + '/' + source + '/copy', {
        method: 'POST',
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300000),
      })
      const result = (await res.json()) as { verified: boolean; path: string }
      if (!result.verified) throw Error('Could not verify the cloud copy.')
      say('Cloud copy verified · ' + result.path)
    } else {
      if (!t.account) throw Error('Reconnect the original account first.')
      await json(
        origin,
        '/cloud/' + t.provider + '/disconnect',
        {},
        accountTransport(t.provider, t.account),
      )
      say('Provider credentials removed. Previously uploaded data is still in cloud storage.')
    }
    confirm(undefined)
  }
  const t = action?.target
  return (
    <section className="stack">
      <h2 className="sectionTitle">
        <CloudUpload />
        Cloud backup copies
      </h2>
      <p>
        Keep verified ZIPs in a separate cloud folder. Server files remain primary. Cloud copies are
        readable by your provider. Each ZIP must be 96 MiB or smaller. Manage cloud retention in your
        provider account.
      </p>
      {targets.map((dest) => (
        <div className="stack" key={dest.provider}>
          <strong>
            {providerNames[dest.provider]} ·{' '}
            {dest.enabled ? 'Automatic copies on' : dest.account ? 'Linked' : 'Disconnected'}
          </strong>
          {dest.account && <small>Account {dest.account}</small>}
          {dest.folder && <small>{dest.folder}</small>}
          {dest.status && (
            <p className={dest.status === 'verified' ? 'muted' : 'warning'}>
              Last copy {dest.status} {dest.time && '· ' + new Date(dest.time).toLocaleString()}
            </p>
          )}
          {dest.mismatch && (
            <p className="warning">
              Reconnect the original account before backing up to this provider.
            </p>
          )}
          <div className="row wrap">
            {location.origin === origin ? (
              <button
                className="secondary"
                disabled={busy || !active}
                onClick={() => start(() => link(dest.provider))}
              >
                {dest.account ? 'Renew access' : 'Connect ' + providerNames[dest.provider]}
              </button>
            ) : (
              <p>Use the app at {origin} to link a storage account.</p>
            )}
            {dest.account && (
              <>
                {!dest.mismatch && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy || !active}
                      onClick={() => confirm({ target: dest, kind: 'automatic' })}
                    >
                      {dest.enabled ? 'Stop automatic copies' : 'Set up automatic copies'}
                    </button>
                    {!!items?.length && (
                      <button
                        className="secondary"
                        disabled={busy || !active}
                        onClick={() => {
                          select(items[0].id)
                          confirm({ target: dest, kind: 'once' })
                        }}
                      >
                        Copy a backup
                      </button>
                    )}
                  </>
                )}
                <button
                  className="plain"
                  disabled={busy || !active}
                  onClick={() => confirm({ target: dest, kind: 'unlink' })}
                >
                  Unlink account
                </button>
              </>
            )}
          </div>
        </div>
      ))}
      <div>
        <button className="plain" disabled={busy || !active} onClick={() => start(load)}>
          <RefreshCw />
          Check cloud copies
        </button>
      </div>
      {!action && <Danger message={error} />}
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {action && t && (
        <Modal title={providerNames[t.provider] + ' backups'} close={() => !busy && confirm(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void start(effect)
            }}
          >
            <p>Account {t.account}</p>
            {action.kind === 'unlink' ? (
              <p className="warning">
                This ends access for every vault using this account on this server. Automatic backups
                stop. Other devices must reconnect. Local edits and uploaded ZIPs are kept.
              </p>
            ) : action.kind === 'automatic' && t.enabled ? (
              <p>Stop sending new backup copies. Existing archives stay in the provider folder.</p>
            ) : (
              <>
                <p>
                  Upload {action.kind === 'once' ? 'this ZIP' : 'each future server backup'} including
                  all notes and attachments. Notive will read it back to verify the checksum. Older
                  cloud copies remain until you remove them.
                </p>
                {action.kind === 'once' && (
                  <label className="field">
                    Server backup on this page
                    <select value={source} onChange={(e) => select(e.target.value)}>
                      {items?.map((b) => (
                        <option key={b.id} value={b.id}>
                          {new Date(b.created).toLocaleString()} · {Math.ceil(b.size / 1024)} KiB
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <Danger message={error} />
            <div className="actions">
              <button
                type="button"
                className="plain"
                disabled={busy}
                onClick={() => confirm(undefined)}
              >
                Cancel
              </button>
              <button
                className={action.kind === 'unlink' ? 'destructive' : 'primary'}
                disabled={busy || !active}
              >
                {busy
                  ? 'Working…'
                  : action.kind === 'unlink'
                    ? 'Remove server credentials'
                    : action.kind === 'once'
                      ? 'Upload and verify'
                      : t.enabled
                        ? 'Stop copying'
                        : 'Enable backup copies'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  )
}
