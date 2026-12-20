import { useState, useEffect } from 'react'
import { ArrowRight, ExternalLink, Lock, RefreshCw, Server } from 'lucide-react'
import { hostedWeb, checkHostedServices } from './hosted-services.tsx'
import type { Remote, Vault } from '../../packages/types/index.ts'
import { DeviceSignIn, startDevice } from './DeviceSignIn.tsx'
import { nativeShell, providerLogin } from '../../packages/providers/shell.ts'
import { AttachmentPolicy } from './Offline.tsx'
import { db } from '../../packages/storage/db.ts'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import { brand } from '../../packages/ui/brand.ts'
import { safeOrigin } from '../../packages/security/paths.ts'
import { accountTransport, json } from '../../packages/providers/http.ts'
import { errorText } from '../../packages/core/bytes.ts'

export const providerNames = {
  directory: 'Folder on this device',
  server: 'Self-hosted server',
  google: 'Google Drive',
  dropbox: 'Dropbox',
  onedrive: 'OneDrive',
}
// Only the provider name survives the redirect. Keep private provider diagnostics out of the URL and UI.
const advice = {
  onedrive:
    'If Microsoft showed “Need admin approval”, ask your work or school IT team to review Notive. Only your organisation can approve access.',
  google:
    'If Google blocked access on a work or school account, ask your Google Workspace administrator to review Notive.',
  dropbox:
    'If Dropbox says the app has reached its user limit, the app owner must resolve this before new accounts can connect.',
}

export function storageSignInHelp(kind: string | null) {
  if (kind !== 'onedrive' && kind !== 'google' && kind !== 'dropbox') return
  return { kind, title: providerNames[kind] + ' sign-in didn’t finish', advice: advice[kind] } as const
}

export const oneDriveNotice =
  'Work or school accounts may need administrator approval. Choose “Use another account” if Microsoft doesn’t list the account you need.'

interface Setup {
  needsSetup: boolean
  oidc?: boolean
  user?: string
  available: Remote[]
  linked?: Remote[]
  hosted: boolean
  cloudOnly?: boolean
  maxFileBytes?: number
}
interface Location {
  id: string
  name: string
}
// Check the public deployment manifest only when a user opens a hosted
// provider. Local notes and their metadata are never part of this request.
async function hostedProvider(origin: string, provider: Remote) {
  const response = await fetch(safeOrigin(origin) + '/availability.json', {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(8000),
  }).catch(() => undefined)
  if (response?.ok && response.headers.get('Content-Type')?.includes('application/json')) {
    const availability = await response.json().catch(() => null)
    if (availability?.storage === 'local') return false
  }
  const info = await json<Setup>(origin, '/setup')
  return !info.cloudOnly || !Array.isArray(info.available) || info.available.includes(provider)
}
export function Connect({
  kind,
  choose,
  close,
  vaults,
  resume,
  initial,
}: {
  kind: Remote
  resume?: boolean
  initial?: string
  choose: (v: Vault) => void
  close: () => void
  vaults: Vault[]
}) {
  const [mode, policy] = useState<NonNullable<Vault['attachmentMode']>>(() =>
    matchMedia('(pointer: coarse)').matches ? 'large' : 'all',
  )
  const native = nativeShell()
  const hosted = (import.meta.env.VITE_HOSTED_ORIGIN ?? brand.hostedOrigin) as string
  const preset = native && kind !== 'server' ? hosted : ''
  const [custom, setCustom] = useState(false)
  const [origin, setOrigin] = useState(
    initial ??
      (native ? preset : kind === 'server' && location.origin === hosted ? '' : location.origin),
  )
  const [pair, setPair] = useState<{
    challenge: Awaited<ReturnType<typeof startDevice>>
    renew: boolean
  }>()
  const [pairing, setPairing] = useState(false)
  const [setup, setSetup] = useState<Setup>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const publicProvider =
    !resume && kind !== 'server' && !custom && hostedWeb() && origin === location.origin
  const [checking, setChecking] = useState(publicProvider)
  useEffect(() => {
    let active = true
    setUnavailable(false)
    setFailed(false)
    if (publicProvider) {
      setChecking(true)
      void checkHostedServices().then((status) => {
        if (!active) return
        setFailed(!!status.failed)
        setUnavailable(!status.storage?.includes(kind))
        setChecking(false)
      })
    } else if (!resume && kind !== 'server' && origin === hosted && !custom) {
      setChecking(true)
      void hostedProvider(origin, kind)
        .then((available) => {
          if (active) setUnavailable(!available)
        })
        .catch(() => {
          /* A native connection may still use its own configured server. */
        })
        .finally(() => {
          if (active) setChecking(false)
        })
    } else {
      setChecking(false)
    }
    return () => {
      active = false
    }
  }, [kind, resume, origin, hosted, custom, publicProvider, retry])
  const [name, setName] = useState('My vault'),
    [user, setUser] = useState(''),
    [password, setPassword] = useState(''),
    [key, setKey] = useState('')
  const [locations, setLocations] = useState<Location[]>(),
    [account, setAccount] = useState(''),
    [link, setLink] = useState('')
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'Could not reach that server. Open its HTTPS address directly, check connectivity and allow this origin.'
          : errorText(e),
      )
    } finally {
      setBusy(false)
    }
  }
  const discover = async (info: Setup, renew = false, afterPair = false) => {
    if (!Array.isArray(info.available) || typeof info.needsSetup !== 'boolean')
      throw Error('This address is not a compatible Notive server.')
    setSetup(info)
    if (kind === 'server' && info.cloudOnly)
      throw Error('Enter the address of your own Notive server. This address is for cloud connections.')
    if (kind !== 'server' && info.hosted && !info.available.includes(kind))
      throw Error(
        providerNames[kind] +
          ' sign-in is not available here yet. You can keep working locally and connect later.',
      )
    if (native && kind !== 'server' && !info.available.includes(kind))
      throw Error(
        providerNames[kind] + ' is not enabled on this server. Local vaults are still available.',
      )
    if (native && info.needsSetup)
      throw Error('The site owner needs to finish setup in a browser first.')
    if (native && (renew || !info.user || !info.linked?.includes(kind))) {
      if (afterPair) throw Error('This server could not confirm the app session. Try connecting again.')
      setPair({
        challenge: await startDevice(safeOrigin(origin), kind, info.cloudOnly ? info.user : undefined),
        renew,
      })
      return
    }
    if (kind === 'server') {
      if (!info.user) return
      setAccount(info.user)
      setLocations((await json<{ vaults: Location[] }>(origin, '/vaults')).vaults)
      return
    }
    if (!info.available.includes(kind))
      throw Error(
        'This installation has no ' +
          providerNames[kind] +
          ' app registration. Ask its administrator to configure the provider. Local vaults and ZIP import work without credentials.',
      )
    if (!info.user && !info.hosted) return
    const auth = await json<{ url?: string; account?: string; link?: string }>(
      origin,
      '/cloud/' + kind + '/authorize',
      { returnOrigin: native ? safeOrigin(origin) : location.origin, renew },
    )
    if (auth.url) {
      location.assign(providerLogin(kind, auth.url))
      return
    }
    if (!auth.account || !auth.link) throw Error('Storage authorisation incomplete.')
    setLink(auth.link)
    setAccount(auth.account)
    setLocations(
      (
        await json<{ vaults: Location[] }>(
          origin,
          '/cloud/' + kind + '/vaults',
          undefined,
          accountTransport(kind, auth.account, undefined, auth.link),
        )
      ).vaults,
    )
  }
  const chooseRoot = async (item?: Location) => {
    const root =
      item ??
      (await json<Location>(
        origin,
        kind === 'server' ? '/vaults' : '/cloud/' + kind + '/vaults',
        {
          name,
        },
        kind === 'server' ? undefined : accountTransport(kind, account, undefined, link),
      ))
    const connection = {
      provider: kind,
      origin: safeOrigin(origin),
      account,
      root: root.id,
      linkId: link || undefined,
    }
    const existing = vaults.find(
      (v) =>
        v.connection?.provider === kind &&
        v.connection.origin === connection.origin &&
        v.connection.account === account &&
        v.connection.root === root.id,
    )
    if (existing) {
      const state = await db.statuses.get(existing.id)
      if (state?.state === 'auth')
        await db.statuses.put({
          ...state,
          state: 'idle',
          paused: false,
          problem: undefined,
          retry: undefined,
        })
    }
    if (existing) {
      choose(existing)
      return
    }
    const vault = await db.createVault(root.name, [], connection)
    choose(await db.configure(vault.id, { attachmentMode: mode }))
  }
  useEffect(() => {
    if (resume)
      void run(async () => {
        const info = await json<Setup>(origin, '/setup')
        if (!info.user)
          throw Error('The session was lost after sign-in. Allow cookies on this site and try again.')
        await discover(info)
      })
  }, [])
  const signIn =
    !native &&
    setup &&
    !setup.cloudOnly &&
    !setup.user &&
    (kind === 'server' || (!setup.hosted && setup.available.includes(kind)))
  const sso = () =>
    run(async () => {
      if (location.origin !== safeOrigin(origin))
        throw Error('Open the server’s own HTTPS address to use single sign-on.')
      const { url } = await json<{ url: string }>(origin, '/auth/oidc/authorize', { mode: 'login' })
      const login = new URL(url)
      if (login.protocol !== 'https:' || login.username || login.password)
        throw Error('Check your configured identity provider.')
      location.assign(login.href)
    })
  const submit = () =>
    run(async () => {
      if (checking || unavailable) return
      if (locations) return chooseRoot()
      if (!signIn) {
        if (location.origin === origin && document.querySelector('meta[name="folio-local"]'))
          throw Error(
            'The portable build contains the local app. Open an installation with cloud credentials, or enter your self-hosted HTTPS address. Local vaults work here without sign-in.',
          )
        safeOrigin(origin)
        await discover(await json<Setup>(origin, '/setup'))
        return
      }
      const info = await json<Setup>(origin, setup.needsSetup ? '/setup' : '/auth/login', {
        username: user,
        password,
        ...(setup.needsSetup ? { key } : {}),
      })
      setPassword('')
      setKey('')
      await discover(info)
    })
  if (publicProvider && (checking || unavailable)) {
    return (
      <Modal title={providerNames[kind]} close={close}>
        <p role="status">
          {checking
            ? 'Checking ' + providerNames[kind] + '…'
            : failed
              ? 'Couldn’t check ' +
                providerNames[kind] +
                '. Check your internet connection and try again.'
              : providerNames[kind] +
                ' sign-in is not available yet. Notive needs to enable this connection before you can link your account.'}
        </p>
        {!checking && (
          <>
            <p>
              Signing in to Notive keeps your notes on this device. You can still create a local vault
              or import a ZIP.
            </p>
            <a
              href="/welcome/storage/#providers"
              target="_blank"
              rel="noopener noreferrer"
              className="storageGuide"
            >
              How storage works <ExternalLink size={14} aria-hidden="true" />
            </a>
          </>
        )}
        <div className="actions">
          <button type="button" className="plain" onClick={close}>
            {checking ? 'Cancel' : 'Got it'}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={checking}
            onClick={() => setRetry((n) => n + 1)}
          >
            <RefreshCw /> Check again
          </button>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title={providerNames[kind]} close={() => !busy && !pairing && close()}>
      {pair ? (
        <DeviceSignIn
          origin={safeOrigin(origin)}
          challenge={pair.challenge}
          renew={pair.renew}
          cancel={() => {
            setError('')
            setPair(undefined)
          }}
          complete={async () => {
            setPairing(true)
            try {
              await discover(await json<Setup>(origin, '/setup'), false, true)
              setPair(undefined)
            } finally {
              setPairing(false)
            }
          }}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {locations ? (
            <>
              <p>
                {kind === 'server'
                  ? 'Connected to ' + new URL(origin).host + (user ? ' as ' + user : '')
                  : 'Connected as ' + account}
                . Select a vault or create an empty folder. Existing files stay intact.
              </p>
              <AttachmentPolicy value={mode} choose={policy} />
              <div className="menu">
                {locations.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    disabled={busy}
                    onClick={() => run(() => chooseRoot(item))}
                  >
                    <Server />
                    {item.name}
                  </button>
                ))}
              </div>
              <label className="field">
                New vault name
                <input value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
            </>
          ) : !signIn ? (
            <>
              {(kind === 'server' || (native && (!preset || custom) && !initial)) && (
                <>
                  <p>
                    {native
                      ? 'Use the HTTPS address from your host. You’ll sign in using your device’s browser.'
                      : 'Enter the secure address of your server. Use the app at that address if your browser blocks cross-site cookies.'}
                  </p>
                  <label className="field">
                    Server address
                    <input
                      data-focus
                      type="url"
                      placeholder="https://"
                      required
                      disabled={busy}
                      value={origin}
                      onChange={(e) => {
                        setOrigin(e.target.value)
                        setSetup(undefined)
                        setError('')
                      }}
                    />
                  </label>
                </>
              )}
              {kind !== 'server' && (
                <>
                  {unavailable ? (
                    <p role="status">
                      {providerNames[kind]} sign-in is not available yet. Create a local vault or import
                      a ZIP now. You can connect your storage later without starting over.
                    </p>
                  ) : (
                    <>
                      {(publicProvider || (native && origin === hosted)) && (
                        <p>
                          If you’re signed in to Notive, connecting {providerNames[kind]} adds a way to
                          sign in to that account. Otherwise, you’ll sign in or create a Notive account.
                        </p>
                      )}
                      <p>
                        {providerNames[kind]} will store your Markdown and attachments in an app folder.
                        This device keeps a working copy.
                        {kind === 'google' &&
                          ' Only files shared with or created by this app are visible. To bring in an existing folder, import it first.'}
                        {kind === 'onedrive' && ' ' + oneDriveNotice}
                      </p>
                      <p>
                        {origin === hosted ? 'Notive’s hosted service' : 'Your server'} handles sign-in,
                        stores encrypted provider tokens and processes files during sync. Large uploads
                        use encrypted temporary chunks that expire after one hour. Your files are
                        readable by the storage provider. Disconnecting leaves cloud notes intact.
                      </p>
                      {origin === hosted && (
                        <p>
                          The hosted service accepts files up to 16 MiB each. You can keep larger files
                          locally.
                        </p>
                      )}
                    </>
                  )}
                  {native && !!preset && !initial && (
                    <button
                      type="button"
                      className="plain"
                      disabled={busy}
                      onClick={() => {
                        setCustom(!custom)
                        setOrigin(custom ? preset : '')
                        setSetup(undefined)
                        setError('')
                      }}
                    >
                      {custom ? 'Use Notive’s hosted service' : 'Use my own server'}
                    </button>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <p>
                {setup.needsSetup
                  ? 'Create the administrator account. Use the key in config/setup.key on the server. Keep the key private. After setup you can sign in on other devices.'
                  : 'Sign in to your personal server.'}
              </p>
              {setup.oidc &&
                kind === 'server' &&
                !setup.needsSetup &&
                (origin === location.origin ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void sso()}
                  >
                    <Lock />
                    Use single sign-on
                  </button>
                ) : (
                  <p>For single sign-on, open {origin} in your browser.</p>
                ))}
              {setup.needsSetup && (
                <label className="field">
                  Setup key
                  <input
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    required
                  />
                </label>
              )}
              <label className="field">
                Username
                <input
                  autoComplete="username"
                  required
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                />
              </label>
              <label className="field">
                Password
                <input
                  type="password"
                  minLength={setup.needsSetup ? 12 : 1}
                  autoComplete={setup.needsSetup ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            </>
          )}
          {setup?.needsSetup && signIn && (
            <details>
              <summary>Optional cloud setup</summary>
              <p>
                After setup, register only the services you need. Configure the client ID and secret in
                the server’s environment. The redirect address for each provider is shown below.
              </p>
              {['google', 'onedrive', 'dropbox'].map((k) => (
                <p key={k}>
                  <code>
                    {origin}/api/v1/cloud/{k}/callback
                  </code>
                </p>
              ))}
              <p>
                See docs/CLOUD.md for the required app-folder permissions. Never enter secrets in a
                vault.
              </p>
            </details>
          )}
          <Danger message={error} />
          {error && setup?.user && kind !== 'server' && setup.available.includes(kind) && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => run(() => discover(setup, true))}
            >
              Sign in to {providerNames[kind]} again
            </button>
          )}
          <div className="actions">
            <button
              type="button"
              disabled={busy}
              className={unavailable ? 'primary' : 'plain'}
              onClick={close}
            >
              {unavailable ? 'Got it' : 'Cancel'}
            </button>
            {!unavailable && (
              <button disabled={busy || checking} className="primary">
                {signIn && setup.needsSetup ? <Lock /> : <ArrowRight />}
                {checking
                  ? 'Checking availability…'
                  : busy
                    ? 'Connecting…'
                    : locations
                      ? 'Create vault'
                      : signIn
                        ? setup.needsSetup
                          ? 'Create administrator'
                          : 'Sign in'
                        : kind === 'server'
                          ? 'Connect'
                          : 'Continue to ' + providerNames[kind]}
              </button>
            )}
          </div>
        </form>
      )}
    </Modal>
  )
}
