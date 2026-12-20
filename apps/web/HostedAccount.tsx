import { useEffect, useRef, useState } from 'react'
import {
  KeyRound,
  UserRoundPlus,
  ShieldCheck,
  CircleUserRound,
  LogOut,
  ChevronRight,
} from 'lucide-react'
import { errorText } from '../../packages/core/bytes.ts'
import { db } from '../../packages/storage/db.ts'
import { json, RequestError, accountTransport } from '../../packages/providers/http.ts'
import { nativeShell } from '../../packages/providers/shell.ts'
import { hosted, hostedWeb, nativeAccountAvailable, useHostedServices } from './hosted-services.tsx'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import type { Cloud } from '../../packages/types/index.ts'
import { DeviceSignIn, startDevice } from './DeviceSignIn.tsx'
import { providerNames } from './Connect.tsx'
import { storageOptions } from './storage-options.tsx'
import { canUsePasskeys, verifyPasskey } from './passkey.ts'
import { checkPending } from './AccountPanel.tsx'
import './hosted.css'

const displayName = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._’'-]*$/u
function clean(value: string) {
  const name = value.trim()
  if (!displayName.test(name) || name.length > 48)
    throw Error(
      'Start with a letter or number. Use up to 48 letters, numbers, spaces or simple punctuation.',
    )
  return name
}
function explain(error: unknown) {
  if (
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'AbortError')
  )
    return 'Passkey verification was cancelled or timed out. You can try again.'
  if (error instanceof DOMException && error.name === 'InvalidStateError')
    return 'That passkey is already registered. Choose another device or passkey manager.'
  if (error instanceof DOMException && error.name === 'NotSupportedError')
    return 'Use an up-to-date browser and enable a screen lock or passkey manager.'
  if (error instanceof TypeError) return 'Could not reach Notive. Check your connection and try again.'
  if (error instanceof RequestError && error.status === 429)
    return 'Too many attempts. Wait a minute and try again.'
  return errorText(error)
}
function useTask() {
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      pending.current?.abort()
      pending.current = null
    },
    [],
  )
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    warn('')
    try {
      await task(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) warn(explain(e))
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  return { busy, error, warn, run }
}

function StorageSignIn({ connect, disabled }: { connect: Connect; disabled: boolean }) {
  const { storage } = useHostedServices()
  if (!storage?.length) return null
  return (
    <div className="accountStorage" role="group" aria-label="Sign in with storage">
      <div className="separator">Sign in with storage</div>
      <p>
        Choose a linked provider to sign in. A new provider creates a separate account. To add storage
        to an existing account, sign in to that account first.
      </p>
      <div className="pickList">
        {storageOptions.map(({ id, label, icon }) =>
          id === 'server' || !storage.includes(id) ? null : (
            <button
              key={id}
              aria-label={'Sign in with ' + label}
              type="button"
              disabled={disabled}
              onClick={() => connect(id)}
            >
              <span className="providerIcon">{icon}</span>
              {label}
              <ChevronRight aria-hidden="true" />
            </button>
          ),
        )}
      </div>
    </div>
  )
}

export function PasskeyForm({
  complete,
  connect,
  existingOnly = false,
}: {
  complete: () => Promise<void>
  connect?: Connect
  existingOnly?: boolean
}) {
  const [mode, setMode] = useState<'login' | 'create' | 'recover'>('login')
  const [name, rename] = useState('')
  const [code, enter] = useState('')
  const { busy, error, warn, run } = useTask()
  const alternatives = connect && !existingOnly && <StorageSignIn connect={connect} disabled={busy} />
  if (!canUsePasskeys())
    return (
      <>
        <p className="warning">
          Open this page in a browser that supports passkeys. Local vaults work without an account.
        </p>
        {alternatives}
      </>
    )
  const change = (page: typeof mode) => {
    setMode(page)
    warn('')
    enter('')
  }
  const submit = async (signal: AbortSignal) => {
    if (mode === 'create') await verifyPasskey({ action: 'create', name: clean(name) }, signal)
    else if (mode === 'recover') {
      const value = code.trim()
      if (!/^[a-zA-Z0-9_-]{43}$/.test(value)) throw Error('Enter your full 43-character recovery code.')
      enter('')
      await verifyPasskey({ action: 'recover', code: value }, signal)
    } else await verifyPasskey({ action: 'login' }, signal)
    signal.throwIfAborted()
    await complete()
  }
  return (
    <form
      className="notiveAccess"
      onSubmit={(e) => {
        e.preventDefault()
        void run(submit)
      }}
    >
      {mode === 'login' ? (
        <>
          <p>
            Use the passkey you saved for Notive. You can use your device PIN, fingerprint or face to
            unlock it.
          </p>
          <button className="primary" disabled={busy} data-focus>
            <KeyRound /> Sign in with a passkey
          </button>
          {!existingOnly && (
            <button
              className="secondary"
              type="button"
              disabled={busy}
              onClick={() => change('create')}
            >
              <UserRoundPlus /> Create an account
            </button>
          )}
          <button className="plain" type="button" disabled={busy} onClick={() => change('recover')}>
            Use a recovery code
          </button>
          {alternatives}
        </>
      ) : (
        <>
          {mode === 'create' ? (
            <>
              <p>Choose a name you’ll recognise when your device asks which passkey to use.</p>
              <NameField name={name} change={rename} />
              <p>
                Notive stores your display name and public passkey details. Your device handles
                verification. You can delete your account at any time.
              </p>
            </>
          ) : (
            <>
              <p>
                Use a saved recovery code to create a new passkey. This replaces your existing passkeys
                and signs out all other sessions.
              </p>
              <label className="field">
                Recovery code
                <input
                  type="password"
                  required
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  value={code}
                  onChange={(e) => enter(e.target.value)}
                />
              </label>
            </>
          )}
          <button className="primary" disabled={busy}>
            <KeyRound /> {mode === 'create' ? 'Create account with a passkey' : 'Recover account'}
          </button>
          <button className="plain" type="button" disabled={busy} onClick={() => change('login')}>
            Back to sign in
          </button>
        </>
      )}
      {busy && <p role="status">Follow the passkey prompt on your device.</p>}
      <Danger message={error} />
    </form>
  )
}

function NameField({ name, change }: { name: string; change: (name: string) => void }) {
  return (
    <label className="field">
      Display name
      <input
        required
        value={name}
        autoComplete="nickname"
        maxLength={48}
        placeholder="Your name"
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}

type User = {
  signedIn: true
  account: string
  name: string
  recovery: boolean
  freshUntil: number
  devices: number
  passkeys: { ref: string; created: number; lastUsed: number | null }[]
  providers: { provider: Cloud; account: string; link: string }[]
  available: Cloud[]
}
type Profile = User | { signedIn: false }
type Connect = (provider: Cloud) => void

export function HostedAccount({ connect, settings = false }: { connect: Connect; settings?: boolean }) {
  const native = nativeShell()
  const origin = native ? hosted : location.origin
  const { accounts } = useHostedServices()
  const [open, toggle] = useState(false)
  if (!native && (!hostedWeb() || !accounts)) return null
  return (
    <>
      <button
        className={settings ? 'secondary' : 'accountEntry'}
        aria-label="Notive account"
        title="Notive account"
        onClick={() => toggle(true)}
      >
        <CircleUserRound aria-hidden="true" />
        <span>{settings ? 'Notive account' : 'Account'}</span>
      </button>
      {open && (
        <AccountDialog
          origin={origin}
          close={() => toggle(false)}
          connect={(provider) => {
            toggle(false)
            connect(provider)
          }}
        />
      )}
    </>
  )
}

// The website can link directly to account management even if a vault resumes.
export function AccountLink({ connect }: { connect: Connect }) {
  const [open, show] = useState(false)
  useEffect(() => {
    if (!hostedWeb()) return
    const visit = () => {
      if (location.hash !== '#account') return
      history.replaceState(history.state, '', location.pathname + location.search)
      show(true)
    }
    visit()
    window.addEventListener('hashchange', visit)
    return () => window.removeEventListener('hashchange', visit)
  }, [])
  return open ? (
    <AccountDialog
      origin={location.origin}
      close={() => show(false)}
      connect={(kind) => {
        show(false)
        connect(kind)
      }}
    />
  ) : null
}

function AccountDialog({
  origin,
  close,
  connect,
}: {
  origin: string
  close: () => void
  connect: Connect
}) {
  const native = nativeShell()
  const [profile, update] = useState<Profile>()
  const [challenge, pair] = useState<Awaited<ReturnType<typeof startDevice>>>()
  const { busy, error, run } = useTask()
  const refresh = async () => {
    if (native && !(await nativeAccountAvailable()))
      throw Error('Account sign-in is not enabled here yet. You can still use a local vault.')
    const result = await json<Profile>(origin, '/auth/profile')
    if (typeof result?.signedIn !== 'boolean')
      throw Error('Could not check this account. Try again later.')
    update(result)
  }
  useEffect(() => {
    void run(refresh)
  }, [])
  return (
    <Modal title="Notive account" close={close}>
      {challenge ? (
        <DeviceSignIn
          origin={origin}
          challenge={challenge}
          renew={false}
          cancel={() => pair(undefined)}
          complete={async () => {
            await refresh()
            pair(undefined)
          }}
        />
      ) : profile?.signedIn ? (
        <ProfilePanel
          key={profile.account}
          user={profile}
          origin={origin}
          connect={connect}
          refresh={refresh}
        />
      ) : profile ? (
        <>
          {native ? (
            <>
              <p>
                Open Notive in your default browser to create an account or sign in. You’ll confirm an
                eight-digit code before linking this app.
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => void run(async () => pair(await startDevice(origin, 'account')))}
              >
                <KeyRound /> Continue in browser
              </button>
            </>
          ) : (
            <PasskeyForm complete={refresh} connect={connect} />
          )}
          <p className="accountHint">
            <ShieldCheck /> Your local vaults stay on this device. Sign-in alone doesn’t upload or sync
            your notes.
          </p>
        </>
      ) : busy ? (
        <p role="status">Checking sign-in…</p>
      ) : (
        <button className="secondary" onClick={() => void run(refresh)}>
          Try again
        </button>
      )}
      <Danger message={error} />
    </Modal>
  )
}

type View = 'home' | 'keys' | 'rename' | 'revoke' | 'delete' | 'recovery' | 'remove' | 'disconnect'
type PanelProps = { user: User; origin: string; connect: Connect; refresh: () => Promise<void> }

function ProfilePanel({ user, origin, connect, refresh }: PanelProps) {
  const native = nativeShell()
  const { account, passkeys, providers, devices } = user
  const [mode, view] = useState<View>('home')
  const [ref, select] = useState('')
  const [service, choose] = useState<Cloud>()
  const [name, rename] = useState(user.name)
  const [typed, type] = useState('')
  const [recovery, reveal] = useState('')
  const [message, say] = useState('')
  const { busy, error, warn, run } = useTask()
  const recent = user.freshUntil > Date.now()
  function navigate(page: View) {
    warn('')
    say('')
    type('')
    reveal('')
    view(page)
  }
  const act = (task: (signal: AbortSignal) => Promise<unknown>, next: View, notice = '') =>
    void run(async (signal) => {
      await task(signal)
      signal.throwIfAborted()
      await refresh()
      navigate(next)
      say(notice)
    })
  const exit = (everywhere: boolean) =>
    act(() => json(origin, everywhere ? '/auth/revoke-all' : '/auth/logout', {}), 'home')
  const removeAccount = () =>
    act(async () => {
      await checkPending({ origin })
      await json(origin, '/auth/delete', { account, confirmation: typed, vaults: [] })
    }, 'home')
  const revoke = () =>
    act(
      async () => {
        const connection = providers.find((p) => p.provider === service)
        if (!connection) throw Error('This storage connection has changed. Reopen your account.')
        const active = (await db.vaults.toArray()).some(
          (v) =>
            v.connection?.origin === origin &&
            v.connection.provider === connection.provider &&
            v.connection.account === connection.account,
        )
        if (active)
          throw Error(
            'Disconnect this provider’s local vaults from Sync activity first. This keeps any pending edits safe.',
          )
        await json(
          origin,
          '/cloud/' + connection.provider + '/disconnect',
          {},
          accountTransport(connection.provider, connection.account, undefined, connection.link),
        )
      },
      'home',
      'Storage disconnected. Your files remain in your drive.',
    )
  const back = (next: View = 'home') => (
    <button className="plain" disabled={busy} onClick={() => navigate(next)}>
      Back
    </button>
  )
  const saveCode = () =>
    void run(async () => {
      const result = await json<{ code: string }>(origin, '/auth/passkey/recovery', { account })
      reveal(result.code)
    })
  const add = () =>
    act((signal) => verifyPasskey({ action: 'add', account }, signal), 'keys', 'Passkey added.')
  const forget = () =>
    act(
      () => json(origin, '/auth/passkey/remove', { account, ref }),
      'keys',
      'Passkey removed. Other sessions ended.',
    )
  const when = (ts: number) =>
    new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <div className="stack accountDetails" aria-busy={busy}>
      {mode === 'home' ? (
        <>
          <div className="accountIdentity">
            <span aria-hidden="true">{Array.from(user.name)[0].toUpperCase()}</span>
            <div className="grow">
              <strong>{user.name}</strong>
              <p>
                Signed in · {devices} active {devices === 1 ? 'session' : 'sessions'}
              </p>
            </div>
            {!native && (
              <button
                className="plain"
                disabled={busy}
                onClick={() => {
                  rename(user.name)
                  navigate('rename')
                }}
              >
                Edit name
              </button>
            )}
          </div>
          {native ? (
            <p>Manage passkeys and recovery in your browser at {new URL(origin).host}.</p>
          ) : (
            <>
              <button className="secondary" disabled={busy} onClick={() => navigate('keys')}>
                <KeyRound /> Passkeys and recovery <ChevronRight />
              </button>
              {!user.recovery && (
                <p className="accountHint">
                  Keep a way back into your account. Add a backup passkey or save a recovery code.
                </p>
              )}
            </>
          )}
          {user.available.length > 0 ? (
            <section className="accountDrives">
              <h3>Cloud storage</h3>
              {user.available.map((provider) => {
                const linked = providers.some((row) => row.provider === provider)
                return (
                  <div className="row wrap" key={provider}>
                    <div className="grow">
                      <strong>{providerNames[provider]}</strong>
                      {linked && <p>Connected</p>}
                    </div>
                    {linked && (
                      <button
                        className="plain"
                        disabled={busy}
                        onClick={() => {
                          choose(provider)
                          navigate('disconnect')
                        }}
                      >
                        Disconnect
                      </button>
                    )}
                    <button className="secondary" disabled={busy} onClick={() => connect(provider)}>
                      {linked ? 'Open' : 'Connect'}
                      <ChevronRight />
                    </button>
                  </div>
                )
              })}
              <p>Linked providers can sign you back in. Choose a vault to sync files.</p>
            </section>
          ) : (
            <p>Cloud storage is not enabled on this service yet. Your notes stay on this device.</p>
          )}
          <p>Signing out leaves local vaults available to anyone who uses this device profile.</p>
          <button className="secondary" disabled={busy} onClick={() => exit(false)}>
            <LogOut /> Sign out
          </button>
          <div className="row wrap between">
            <button className="plain" disabled={busy} onClick={() => navigate('revoke')}>
              Sign out everywhere
            </button>
            {!native && (
              <button
                className="plain removeAccount"
                disabled={busy}
                onClick={() => navigate('delete')}
              >
                Delete account
              </button>
            )}
          </div>
        </>
      ) : mode === 'keys' ? (
        <>
          <h3>Passkeys</h3>
          {passkeys.length === 0 ? (
            <p>Add a passkey to sign in without reconnecting storage.</p>
          ) : (
            passkeys.map((key, index) => (
              <div className="row" key={key.ref}>
                <div className="grow">
                  <strong>Passkey {index + 1}</strong>
                  <p>
                    Added {when(key.created)}
                    {key.lastUsed && (
                      <>
                        <br />
                        Last used {when(key.lastUsed)}
                      </>
                    )}
                  </p>
                </div>
                {passkeys.length > 1 && (
                  <button
                    className="plain"
                    disabled={busy}
                    onClick={() => {
                      select(key.ref)
                      navigate('remove')
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))
          )}
          {!recent && (
            <p className="warning">
              Sign out and sign back in to make security changes. You’ll have five minutes.
            </p>
          )}
          <button
            className="secondary"
            disabled={busy || !recent || passkeys.length >= 8}
            onClick={add}
          >
            <KeyRound /> Add a passkey
          </button>
          <h3>Recovery code</h3>
          <p>
            {user.recovery
              ? 'You have a recovery code. Generating another will invalidate the old one.'
              : 'Save a single-use code in case you lose your passkeys.'}
          </p>
          <button
            className="secondary"
            disabled={busy || !recent || !passkeys.length}
            onClick={() => navigate('recovery')}
          >
            {user.recovery ? 'Replace recovery code' : 'Get recovery code'}
          </button>
          {back()}
        </>
      ) : mode === 'recovery' ? (
        <>
          <h3>Recovery code</h3>
          {!recovery ? (
            <>
              <p>
                Anyone with this code can replace your passkeys and sign in as you. Keep it in a
                password manager. This will invalidate any earlier code.
              </p>
              <button className="primary" disabled={busy} onClick={saveCode}>
                Generate recovery code
              </button>
              {back('keys')}
            </>
          ) : (
            <>
              <p>Save this code now. You won’t be able to see it again.</p>
              <label className="field">
                One-time recovery code
                <textarea
                  rows={2}
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  value={recovery}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    navigate('keys')
                    await refresh()
                  })
                }
              >
                I saved my code
              </button>
            </>
          )}
        </>
      ) : mode === 'rename' ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              act(
                () => json(origin, '/auth/profile/name', { account, name: clean(name) }),
                'home',
                'Display name updated.',
              )
            }}
          >
            <NameField name={name} change={rename} />
            <p>Your passkey manager may still show the original name.</p>
            <button className="primary" disabled={busy}>
              Save name
            </button>
          </form>
          {back()}
        </>
      ) : mode === 'delete' ? (
        <>
          <h3>Delete your Notive account?</h3>
          <p>
            This permanently removes your profile, passkeys, recovery code and storage connections.
            Other devices will sign out. Local vaults and files in your provider remain. Export a backup
            before continuing. After deletion, remove the saved entry from your passkey manager to avoid
            choosing it again.
          </p>
          {!recent && <p className="warning">Sign in again, then confirm within five minutes.</p>}
          <label className="field">
            Type DELETE ACCOUNT to confirm
            <input value={typed} autoComplete="off" onChange={(e) => type(e.target.value)} />
          </label>
          <button
            className="destructive"
            disabled={busy || !recent || typed !== 'DELETE ACCOUNT'}
            onClick={removeAccount}
          >
            Permanently delete account
          </button>
          {back()}
        </>
      ) : mode === 'remove' ? (
        <>
          <p>
            Remove passkey {passkeys.findIndex((k) => k.ref === ref) + 1}? This signs out other devices.
            You’ll also need to remove the saved entry in your passkey manager.
          </p>
          <button className="destructive" disabled={busy} onClick={forget}>
            Remove passkey
          </button>
          {back('keys')}
        </>
      ) : mode === 'disconnect' ? (
        <>
          <p>
            Disconnect {service && providerNames[service]} for all your devices? This removes Notive’s
            saved access. Existing files stay in your drive.
          </p>
          <button className="destructive" disabled={busy} onClick={revoke}>
            Disconnect storage
          </button>
          {back()}
        </>
      ) : (
        <>
          <p>
            Sign out of Notive on all devices, including this one? Saved local files will remain on
            those devices.
          </p>
          <button className="destructive" disabled={busy} onClick={() => exit(true)}>
            Sign out on every device
          </button>
          {back()}
        </>
      )}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <Danger message={error} />
    </div>
  )
}
