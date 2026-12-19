import { nativeShell } from '../../packages/providers/shell.ts'
import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { json, api } from '../../packages/providers/http.ts'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import { errorText } from '../../packages/core/bytes.ts'
import { db } from '../../packages/storage/db.ts'
import type { Connection } from '../../packages/types/index.ts'

interface Account {
  id: string
  oidc?: string
  linked?: string
  mode: 'local' | 'cloud'
  username?: string
  freshUntil: number
  providers: { provider: string; account: string }[]
  vaults: { id: string; name: string }[]
}
interface Props {
  c: Connection
  active: boolean
  ended: () => Promise<void>
}
export async function checkPending(c: Pick<Connection, 'origin'>) {
  for (const v of await db.vaults.toArray()) {
    if (v.connection?.origin !== c.origin) continue
    if (
      v.migration ||
      (await db.dirty.where('vault').equals(v.id).count()) ||
      (await db.conflicts.where('vault').equals(v.id).count()) ||
      (await db.entries(v.id)).some((f) => f.deferred && !f.deleted)
    )
      throw Error(
        'Finish transfers, resolve conflicts and save all online-only files for “' +
          v.name +
          '” before removing this account.',
      )
  }
}
export function AccountPanel({ c, active, ended }: Props) {
  const [account, set] = useState<Account>()
  const [mode, show] = useState<'list' | 'revoke' | 'password' | 'delete' | 'identity'>('list')
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [message, say] = useState('')
  const [old, password] = useState(''),
    [next, update] = useState(''),
    [verify, repeat] = useState('')
  const [name, user] = useState(''),
    [typed, confirm] = useState(''),
    [accept, transfer] = useState(false)
  const reset = () => {
    password('')
    update('')
    repeat('')
    user('')
    confirm('')
    transfer(false)
    show('list')
    fail('')
  }
  const close = () => {
    if (!busy) {
      set(undefined)
      reset()
    }
  }
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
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
  const open = async () => {
    const info = await json<Account>(c.origin, '/auth/account')
    if (
      c.provider === 'server'
        ? info.id !== c.account
        : !info.providers.some((p) => p.provider === c.provider && p.account === c.account)
    )
      throw Error('This session belongs to a different account. Reconnect the original account first.')
    reset()
    set(info)
  }
  const local = account?.mode === 'local',
    assign = !!account?.vaults.length && mode === 'delete'
  const needsPassword = mode === 'password' || assign
  const execute = async () => {
    if (!account) return
    if (needsPassword && next !== verify) throw Error('The two new passwords do not match.')
    if (mode === 'identity') {
      if (account.linked) {
        await json(c.origin, '/auth/oidc/unlink', { password: old })
        say('Single sign-on unlinked. Other sessions have ended.')
      } else {
        if (location.origin !== c.origin) throw Error('Open your server directly to link this login.')
        const { url } = await json<{ url: string }>(c.origin, '/auth/oidc/authorize', {
          mode: 'link',
          password: old,
        })
        const login = new URL(url)
        if (login.protocol !== 'https:' || login.username || login.password)
          throw Error('Unexpected identity provider.')
        location.assign(login.href)
      }
    } else if (mode === 'password') {
      await json(c.origin, '/auth/password', { account: account.id, password: old, next })
      say('Password updated. Other browser sessions have ended.')
    } else {
      if (mode === 'delete') {
        await checkPending(c)
        const payload = {
          account: account.id,
          confirmation: typed,
          password: local ? old : undefined,
          vaults: account.vaults.map((v) => v.id),
          successor:
            assign && accept
              ? { username: name, password: next, confirm: 'TRANSFER ALL VAULTS' }
              : undefined,
        }
        await api(c.origin, '/auth/delete', { method: 'POST', body: JSON.stringify(payload) })
        say('Account removed. Files and backups remain in storage.')
      } else {
        await json(c.origin, '/auth/revoke-all', {})
        say('All browser sessions have ended.')
      }
      await ended()
    }
    set(undefined)
    reset()
  }
  return (
    <>
      <button className="secondary" disabled={!active || busy} onClick={() => run(open)}>
        <ShieldCheck />
        Manage account
      </button>
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {!account && <Danger message={error} />}
      {account && (
        <Modal title="Manage account" close={close}>
          <p>
            <strong>{account.username ?? 'Cloud sign-in'}</strong>
            <br />
            {c.origin}
          </p>
          {mode === 'list' ? (
            <>
              <p>
                {account.vaults.length} server vaults · {account.providers.length} linked storage
                accounts
              </p>
              {account.providers.map((p) => (
                <small key={p.provider}>
                  {p.provider} · {p.account}
                </small>
              ))}
              <p>
                Signing out leaves local working copies readable on this device. Your connected AI
                clients have separate permissions in AI Connections.
              </p>
              <div className="menu">
                {!nativeShell() && local && (account.oidc || account.linked) && (
                  <button onClick={() => show('identity')}>
                    {account.linked ? 'Unlink' : 'Link'} single sign-on
                  </button>
                )}
                {!nativeShell() && local && (
                  <button onClick={() => show('password')}>Change password</button>
                )}
                <button onClick={() => show('revoke')}>Sign out on all devices</button>
                {nativeShell() ? (
                  <p>Manage your sign-in methods and account at {c.origin} in a browser.</p>
                ) : (
                  <button onClick={() => show('delete')}>Delete account…</button>
                )}
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void run(execute)
              }}
            >
              {mode === 'revoke' ? (
                <p>
                  End all browser sessions now, including this one. Devices need to sign in again to
                  resume syncing.
                </p>
              ) : (
                <>
                  {mode === 'identity' && (
                    <p>
                      {account.linked
                        ? 'Remove the link to ' +
                          account.linked +
                          ' and end other sessions. You can keep using the local password.'
                        : 'Sign in at ' +
                          account.oidc +
                          ' to link that identity to this account. Your local password stays active.'}
                    </p>
                  )}
                  {mode === 'delete' && (
                    <>
                      <p className="warning">
                        This permanently removes your login, linked storage credentials and AI grants.
                        It stops automatic cloud copies. Your cloud files, server files, backups and
                        local working copies remain. Save and export pending changes on every device
                        first.
                      </p>
                      {!local && (
                        <p>
                          For security, confirm within five minutes of signing in.{' '}
                          {Date.now() > account.freshUntil &&
                            'Sign out and reconnect to renew this session.'}
                        </p>
                      )}
                    </>
                  )}
                  {local && (
                    <label className="field">
                      Current password
                      <input
                        type="password"
                        autoComplete="current-password"
                        value={old}
                        onChange={(e) => password(e.target.value)}
                        required
                      />
                    </label>
                  )}
                  {assign && (
                    <>
                      <p>
                        Choose a new administrator. They will receive all server files, backup archives,
                        version history and the audit log for these vaults.
                      </p>
                      <ul>
                        {account.vaults.map((v) => (
                          <li key={v.id}>{v.name}</li>
                        ))}
                      </ul>
                      <label className="field">
                        New administrator username
                        <input
                          required
                          maxLength={64}
                          autoComplete="off"
                          value={name}
                          onChange={(e) => user(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {needsPassword && (
                    <>
                      <label className="field">
                        {assign ? 'New administrator password' : 'New password'}
                        <input
                          type="password"
                          minLength={12}
                          maxLength={1024}
                          autoComplete="new-password"
                          required
                          value={next}
                          onChange={(e) => update(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        Repeat new password
                        <input
                          type="password"
                          minLength={12}
                          maxLength={1024}
                          autoComplete="new-password"
                          required
                          value={verify}
                          onChange={(e) => repeat(e.target.value)}
                        />
                      </label>
                    </>
                  )}
                  {assign && (
                    <label className="check">
                      <input
                        type="checkbox"
                        required
                        checked={accept}
                        onChange={(e) => transfer(e.target.checked)}
                      />
                      Transfer ownership of every listed server vault to this administrator.
                    </label>
                  )}
                  {mode === 'delete' && (
                    <label className="field">
                      Type DELETE ACCOUNT to confirm
                      <input
                        autoComplete="off"
                        required
                        value={typed}
                        onChange={(e) => confirm(e.target.value)}
                      />
                    </label>
                  )}
                </>
              )}
              <Danger message={error} />
              <div className="actions">
                <button type="button" className="plain" disabled={busy} onClick={reset}>
                  Cancel
                </button>
                <button
                  className={mode === 'delete' ? 'destructive' : 'primary'}
                  disabled={busy || !active || (mode === 'delete' && typed !== 'DELETE ACCOUNT')}
                >
                  {busy
                    ? 'Working…'
                    : mode === 'identity'
                      ? account.linked
                        ? 'Unlink identity'
                        : 'Link identity'
                      : mode === 'delete'
                        ? assign
                          ? 'Transfer vaults and delete account'
                          : 'Delete account'
                        : mode === 'revoke'
                          ? 'Sign out everywhere'
                          : 'Change password'}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </>
  )
}
