import { useEffect, useState } from 'react'
import { CheckCircle2, Lock, ShieldCheck } from 'lucide-react'
import { errorText } from '../../packages/core/bytes.ts'
import { json } from '../../packages/providers/http.ts'
import { nativeShell, providerLogin } from '../../packages/providers/shell.ts'
import { Mark, Danger } from '../../packages/ui/controls.tsx'
import { brand } from '../../packages/ui/brand.ts'
import type { Remote } from '../../packages/types/index.ts'
import { PasskeyForm } from './HostedAccount.tsx'
import { oneDriveNotice, providerNames, storageSignInHelp } from './Connect.tsx'

const storage = 'folio:pairing'
const origin = location.origin
type Details = {
  provider: Remote | 'account'
  platform: string
  signedIn: boolean
  requiresAccount?: boolean
  mismatch?: boolean
  username?: string
  storageAccount?: string
  linked: boolean
  hosted: boolean
  expires: number
}
const clear = () => {
  try {
    sessionStorage.removeItem(storage)
  } catch {
    /* Private storage may be unavailable. */
  }
}
export function pairingRequest() {
  if (nativeShell()) return
  const p = new URLSearchParams(location.search)
  const callback = p.has('connected') || p.has('connection_error')
  const direct = location.pathname === '/pair/'
  if (!direct && !callback) return
  let ticket = direct ? location.hash.slice(1) : ''
  const issue = storageSignInHelp(p.get('connection_error'))
  const failure = issue
    ? issue.title + '. ' + issue.advice
    : p.has('connection_error')
      ? 'Sign-in did not finish. Check the selected account and try again.'
      : ''
  try {
    if (ticket) {
      clear()
      if (/^[a-zA-Z0-9_-]{43}$/.test(ticket))
        sessionStorage.setItem(storage, JSON.stringify({ ticket, expires: Date.now() + 600000 }))
    } else {
      const stored = JSON.parse(sessionStorage.getItem(storage) || 'null')
      if (stored && stored.expires > Date.now()) ticket = stored.ticket
      else clear()
    }
  } catch {
    clear()
  }
  if (!ticket && !direct) return
  history.replaceState({}, '', '/pair/')
  return { ticket: /^[a-zA-Z0-9_-]{43}$/.test(ticket) ? ticket : '', failure }
}
export function Pairing({ ticket, failure }: { ticket: string; failure: string }) {
  const [info, details] = useState<Details>()
  const [sso, enableSso] = useState(false)
  const [error, warn] = useState(failure)
  const [user, username] = useState(''),
    [secret, password] = useState(''),
    [code, enter] = useState('')
  const [busy, wait] = useState(false),
    [approved, done] = useState(false)
  const refresh = async () => {
    if (!ticket || location.protocol !== 'https:')
      throw Error('This sign-in link is invalid. Return to your app and start again.')
    const d = await json<Details>(origin, '/auth/device/details', { ticket })
    details(d)
    if (!d.signedIn && (!d.hosted || d.provider === 'server')) {
      const setup = await json<{ oidc?: boolean }>(origin, '/setup')
      enableSso(!!setup.oidc)
    }
  }
  useEffect(() => {
    document.title = 'Connect your device · ' + brand.name
    document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light'
    // Some system browsers reuse the pairing tab and only replace its fragment.
    const newRequest = () => {
      if (/^#[a-zA-Z0-9_-]{43}$/.test(location.hash)) location.reload()
    }
    window.addEventListener('hashchange', newRequest)
    void refresh().catch((e) => warn(errorText(e)))
    return () => window.removeEventListener('hashchange', newRequest)
  }, [])
  const run = async (fn: () => Promise<void>) => {
    if (busy) return
    warn('')
    wait(true)
    try {
      await fn()
    } catch (e) {
      warn(errorText(e))
    } finally {
      wait(false)
    }
  }
  const submit = async () => {
    if (!info) return
    if (info.linked) {
      await json(origin, '/auth/device/approve', {
        ticket,
        code,
        provider: info.provider,
        confirm: true,
      })
      enter('')
      clear()
      done(true)
      return
    }
    await json(origin, '/auth/login', { username: user, password: secret }).finally(() => password(''))
    await refresh()
  }
  const provider = info?.provider
  const connect = async () => {
    if (!provider || provider === 'server' || provider === 'account') return
    if (!sessionStorage.getItem(storage))
      throw Error('Allow temporary tab storage for this site and start again.')
    const auth = await json<{ url: string }>(origin, '/cloud/' + provider + '/authorize', {
      returnOrigin: origin,
      renew: true,
    })
    location.assign(providerLogin(provider, auth.url))
  }
  const singleSignOn = async () => {
    if (!sessionStorage.getItem(storage))
      throw Error('Allow temporary tab storage for this site and start again.')
    const { url } = await json<{ url: string }>(origin, '/auth/oidc/authorize', { mode: 'login' })
    const target = new URL(url)
    if (target.protocol !== 'https:' || target.username || target.password)
      throw Error('Check the configured sign-in address.')
    location.assign(target.href)
  }
  const logout = async () => {
    await json(origin, '/auth/logout', {})
    enter('')
    details(undefined)
    await refresh()
  }
  return (
    <main className="pairPage">
      <section>
        <Mark label />
        {approved ? (
          <>
            <h1>
              <CheckCircle2 /> Device approved
            </h1>
            <p>
              Return to {brand.name} on {info?.platform} to finish. You can close this tab.
            </p>
            <a href="/app/">Open the web app</a>
          </>
        ) : (
          <>
            <h1>Connect {info?.platform ? 'your ' + info.platform + ' app' : 'a device'}</h1>
            {info && provider ? (
              <>
                <p>
                  <strong>{provider === 'account' ? 'Notive account' : providerNames[provider]}</strong>{' '}
                  · {location.host}
                </p>
                {info.mismatch ? (
                  <p className="warning" role="alert">
                    This browser is signed into a different Notive account from your app. Sign out
                    below, then sign in to the account you’re using in the app.
                  </p>
                ) : info.requiresAccount && !info.signedIn ? (
                  <>
                    <p>
                      Sign in to the same Notive account as your app. If you use a linked storage
                      provider, sign in through the web app in a separate tab and check again here.
                    </p>
                    <PasskeyForm complete={refresh} existingOnly />
                    <button className="secondary" disabled={busy} onClick={() => void run(refresh)}>
                      Check browser sign-in
                    </button>
                  </>
                ) : info.linked ? (
                  <>
                    <p>
                      Signed in as <strong>{info.username ?? info.storageAccount}</strong>.
                    </p>
                    <p>
                      The app can read and change your vaults, including files in linked storage, for up
                      to 12 hours. Sign out on all devices in Account to revoke access.
                    </p>
                    <p className="warning">
                      <ShieldCheck /> Only enter the code shown in your own app. Never use a code sent
                      by someone else.
                    </p>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void run(submit)
                      }}
                    >
                      <label className="field">
                        8-digit code
                        <input
                          required
                          inputMode="numeric"
                          pattern="[0-9]{8}"
                          maxLength={9}
                          autoComplete="off"
                          value={code}
                          onChange={(e) => enter(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        />
                      </label>
                      <button disabled={busy || code.length !== 8} className="primary">
                        <Lock />
                        Approve this device
                      </button>
                    </form>
                    {provider !== 'server' && provider !== 'account' && (
                      <button className="secondary" disabled={busy} onClick={() => void run(connect)}>
                        Renew access to {providerNames[provider]}
                      </button>
                    )}
                  </>
                ) : provider === 'account' ? (
                  <PasskeyForm complete={refresh} />
                ) : provider !== 'server' && (info.hosted || info.signedIn) ? (
                  <>
                    <p>
                      Sign in to your storage account. You will return here to approve the device with a
                      code.
                      {provider === 'onedrive' && ' ' + oneDriveNotice}
                    </p>
                    <button className="primary" disabled={busy} onClick={() => void run(connect)}>
                      Continue to {providerNames[provider]}
                    </button>
                  </>
                ) : info.signedIn ? (
                  <p>Use your server account for this request. Sign out below to switch accounts.</p>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void run(submit)
                    }}
                  >
                    <p>Sign in to your server before approving this device.</p>
                    <label className="field">
                      Username
                      <input
                        autoComplete="username"
                        required
                        value={user}
                        onChange={(e) => username(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      Password
                      <input
                        autoComplete="current-password"
                        type="password"
                        required
                        value={secret}
                        onChange={(e) => password(e.target.value)}
                      />
                    </label>
                    <button className="primary" disabled={busy}>
                      <Lock />
                      Sign in
                    </button>
                    {sso && (
                      <button
                        type="button"
                        disabled={busy}
                        className="secondary"
                        onClick={() => void run(singleSignOn)}
                      >
                        Use single sign-on
                      </button>
                    )}
                  </form>
                )}
                {info.signedIn && (
                  <button className="plain" disabled={busy} onClick={() => void run(logout)}>
                    Sign out of this browser
                  </button>
                )}
              </>
            ) : error ? null : (
              <p role="status">Checking the request…</p>
            )}
            <Danger message={error} />
            {error && (
              <button className="plain" disabled={busy} onClick={() => void run(refresh)}>
                Check again
              </button>
            )}
            <a href="/app/" onClick={clear}>
              Leave without approving
            </a>
          </>
        )}
      </section>
    </main>
  )
}
