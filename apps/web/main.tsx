import { Component, Suspense, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { X } from 'lucide-react'
import { nativeShell, mobileHost } from '../../packages/providers/shell.ts'
import { UpdateNotice, registerApp } from './Availability.tsx'
import { Pairing, pairingRequest } from './Pairing.tsx'
import { NativeUpdates } from './NativeUpdates.tsx'
import { AccountLink } from './HostedAccount.tsx'
import { Welcome } from './Welcome.tsx'
import { useData, usePreference } from './hooks.ts'
import { IconButton, Loading, Modal } from '../../packages/ui/controls.tsx'
import { brand } from '../../packages/ui/brand.ts'
import { db } from '../../packages/storage/db.ts'
import type { Vault, Preferences, Remote } from '../../packages/types/index.ts'
import './base.css'
import './desk.css'

// A device can lose the network as soon as the first page opens, before SW installation.
// Keep the core workspace and editor in the initial module graph.
import { Workspace } from './Workspace.tsx'
import { Connect, storageSignInHelp } from './Connect.tsx'
interface InstallEvent extends Event {
  prompt: () => Promise<void>
}
const defaults: Preferences = {
  theme: 'auto',
  font: 'sans',
  size: 16,
  spacing: 1.72,
  accent: brand.accent,
  simple: false,
  contrast: false,
  reduceMotion: false,
}
function theme(p: Preferences, dark: boolean) {
  const root = document.documentElement
  const transitioning = root.dataset.theme && root.dataset.theme !== (dark ? 'dark' : 'light')
  if (transitioning) root.dataset.appearanceChange = 'true'
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.contrast = String(p.contrast)
  root.dataset.reduce = String(p.reduceMotion)
  root.dataset.font = p.font
  const selected = /^#[a-f\d]{6}$/i.test(p.accent) ? p.accent : brand.accent
  const hex = dark && selected === brand.accent ? brand.darkAccent : selected
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const style = root.style
  style.setProperty('--accent', hex)
  style.setProperty('--on', lum > 0.179 ? '#0e0920' : '#fff')
  style.setProperty(
    '--accentInk',
    dark
      ? lum < 0.45
        ? 'color-mix(in srgb,var(--accent) 50%,#f1edff)'
        : hex
      : lum > 0.15
        ? 'color-mix(in srgb,var(--accent) 42%,#1b1248)'
        : hex,
  )
  style.setProperty(
    '--editorFace',
    {
      sans: 'Inter, sans-serif',
      serif: 'var(--serif)',
      mono: 'ui-monospace,monospace',
      readable: 'Verdana, sans-serif',
    }[p.font],
  )
  style.setProperty('--editorSize', p.size / 14 + 'rem')
  style.setProperty('--spacing', String(p.spacing))
  if (transitioning)
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.appearanceChange))
}
function App() {
  const [error, warn] = useState(''),
    [prefs, setPrefs] = usePreference('folio:preferences', defaults)
  const [active, setActive] = usePreference('folio:last', '')
  const [first, setFirst] = useState<string>(),
    [adding, add] = useState(false)
  const [remote, setRemote] = useState<{ kind: Remote; initial?: string; resume?: boolean }>()
  const [problem, showProblem] = useState<ReturnType<typeof storageSignInHelp>>()
  // Only an explicit vault reconnect should use a previous server address.
  const connect = (kind: Remote, initial?: string) => setRemote({ kind, initial })
  const [install, prompt] = useState<InstallEvent>()
  const [osDark, setOsDark] = useState(matchMedia('(prefers-color-scheme: dark)').matches)
  const vaults = useData(() => db.vaults.orderBy('created').toArray(), [], warn)
  const v = vaults?.find((v) => v.id === active)
  const dark = prefs.theme === 'auto' ? osDark : prefs.theme === 'dark'
  useEffect(() => {
    if (!vaults || !/^https?:$/.test(location.protocol)) return
    const params = new URLSearchParams(location.search)
    const token = params.get('connected')
    if (params.has('connection_error')) {
      const provider = params.get('connection_error')
      history.replaceState({}, '', location.pathname)
      const help = storageSignInHelp(provider)
      if (help) showProblem(help)
      else
        warn(
          provider === 'oidc'
            ? 'Single sign-on failed. Sign in with your local password and check the linked identity, issuer and callback address.'
            : 'Could not complete sign-in. Check the selected account and try again from this device.',
        )
    } else if (token && ['server', 'google', 'dropbox', 'onedrive'].includes(token)) {
      setRemote({ kind: token as Remote, resume: true })
      history.replaceState({}, '', location.pathname)
    } else if (params.has('vault') && params.has('note')) {
      const target = vaults.find(
        (x) =>
          x.connection?.provider === 'server' &&
          x.connection.origin === location.origin &&
          x.connection.root === params.get('vault'),
      )
      if (target && target.id !== active) setActive(target.id)
      else if (!target) {
        add(true)
        warn('Connect this server vault to open the linked note.')
      }
    }
  }, [vaults])
  useEffect(() => theme(prefs, dark), [prefs, dark])
  const welcome = !v || adding
  useEffect(() => {
    // Match the PWA and native caption to the surface touching the window edge.
    const root = document.documentElement
    root.dataset.welcome = String(welcome)
    const chrome = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const colour = getComputedStyle(root)
      .getPropertyValue(welcome ? '--base' : '--surface')
      .trim()
    if (chrome && /^#[0-9a-f]{6}$/i.test(colour)) chrome.content = colour
  }, [dark, welcome])
  useEffect(() => {
    document.title = v && !adding ? v.name + ' · ' + brand.name : brand.name
  }, [v, adding])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)'),
      on = () => setOsDark(media.matches)
    const offer = (e: Event) => {
      e.preventDefault()
      prompt(e as InstallEvent)
    }
    const size = () =>
      document.documentElement.style.setProperty(
        '--viewport',
        (window.visualViewport?.height ?? window.innerHeight) + 'px',
      )
    size()
    window.visualViewport?.addEventListener('resize', size)
    media.addEventListener('change', on)
    window.addEventListener('beforeinstallprompt', offer)
    return () => {
      media.removeEventListener('change', on)
      window.removeEventListener('beforeinstallprompt', offer)
      window.visualViewport?.removeEventListener('resize', size)
    }
  }, [])
  const choose = (entry: Vault, path?: string) => {
    setActive(entry.id)
    setFirst(path)
    add(false)
    setRemote(undefined)
    warn('')
  }
  const loading = <Loading />
  return (
    <Suspense fallback={loading}>
      {nativeShell() ? <NativeUpdates /> : <UpdateNotice />}
      <AccountLink connect={connect} />
      {!vaults ? (
        loading
      ) : !v || adding ? (
        <Welcome
          vaults={vaults}
          select={choose}
          connect={connect}
          lost={!!active && !v && !adding}
          dark={dark}
          toggleTheme={() => setPrefs({ ...prefs, theme: dark ? 'light' : 'dark' })}
          back={adding && v ? () => add(false) : undefined}
        />
      ) : (
        <Workspace
          key={v.id}
          vaults={vaults}
          vault={v}
          select={choose}
          first={first}
          add={() => add(true)}
          install={
            install
              ? () => {
                  void install.prompt().catch(() => warn('Use the browser install menu.'))
                  prompt(undefined)
                }
              : undefined
          }
          prefs={prefs}
          setPrefs={setPrefs}
          error={warn}
          connect={connect}
        />
      )}
      {problem && (
        <Modal title={problem.title} close={() => showProblem(undefined)}>
          <p>{problem.advice}</p>
          <p>
            If you cancelled or the request expired, start again in this browser. For an existing vault,
            use the original account.
          </p>
          <div className="actions">
            <button type="button" className="plain" onClick={() => showProblem(undefined)}>
              Go back
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                showProblem(undefined)
                connect(problem.kind)
              }}
            >
              Review sign-in
            </button>
          </div>
        </Modal>
      )}
      {remote && vaults && (
        <Connect
          key={remote.kind}
          resume={remote.resume}
          initial={remote.initial}
          kind={remote.kind}
          choose={choose}
          close={() => setRemote(undefined)}
          vaults={vaults}
        />
      )}
      {error && (
        <div className="toast critical" role="alert">
          {error}
          <IconButton label="Dismiss error" onClick={() => warn('')}>
            <X />
          </IconButton>
        </div>
      )}
    </Suspense>
  )
}
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? (
      <main className="page">
        <h1>We couldn’t open this view.</h1>
        <p>
          Reconnect if an update was interrupted. Your saved vaults remain in browser storage. Avoid
          clearing site data.
        </p>
        <button className="primary" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    ) : (
      this.props.children
    )
  }
}
const pair = pairingRequest()
if (mobileHost()) document.documentElement.dataset.mobile = mobileHost()!.platform
createRoot(document.getElementById('root')!).render(
  <Guard>{pair ? <Pairing {...pair} /> : <App />}</Guard>,
)
if (!pair && !nativeShell()) void registerApp()
