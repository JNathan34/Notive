import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CheckCircle2, Download, RefreshCw, X } from 'lucide-react'
import { IconButton } from '../../packages/ui/controls.tsx'
import { brand } from '../../packages/ui/brand.ts'
import { nativeShell } from '../../packages/providers/shell.ts'

type Status = 'checking' | 'ready' | 'waiting' | 'unavailable'
let status: Status = 'checking'
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
const publish = (value: Status) => {
  if (status === value) return
  status = value
  listeners.forEach((fn) => fn())
}
const useStatus = () => useSyncExternalStore(subscribe, () => status)
const updateText =
  'An update is ready. Save your work, then close every Notive window and tab. Reopen the app to finish.'
let registration: ServiceWorkerRegistration | undefined
let lastCheck = 0

export async function checkForUpdate() {
  if (!registration) {
    await registerApp()
    return
  }
  lastCheck = Date.now()
  await registration.update()
}
export async function registerApp() {
  if (nativeShell()) return
  if (
    !import.meta.env.PROD ||
    !/^https?:$/.test(location.protocol) ||
    !('serviceWorker' in navigator)
  ) {
    publish('unavailable')
    return
  }
  try {
    const r = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    if (!r) throw Error()
    registration = r
    const inspect = () => {
      if (r.waiting && r.active) publish('waiting')
      else if (r.active?.state === 'activated') publish('ready')
      else if (r.installing) publish('checking')
      else publish('unavailable')
    }
    const watch = () => {
      const worker = r.installing
      if (worker) worker.addEventListener('statechange', inspect)
      inspect()
    }
    r.addEventListener('updatefound', watch)
    navigator.serviceWorker.addEventListener('controllerchange', inspect)
    watch()
    void navigator.serviceWorker.ready.then(inspect).catch(() => publish('unavailable'))
    lastCheck = Date.now()
    const verify = () => {
      if (!document.hidden && navigator.onLine && Date.now() - lastCheck > 15 * 60000)
        void checkForUpdate().catch(() => {})
    }
    document.addEventListener('visibilitychange', verify)
    window.addEventListener('online', () => {
      void checkForUpdate().catch(() => {})
    })
  } catch {
    publish('unavailable')
  }
}

export function OfflineLabel() {
  const s = useStatus()
  if (nativeShell()) return <>Local vaults work offline</>
  return (
    <span role="status">
      {s === 'unavailable'
        ? 'Offline launch unavailable'
        : s === 'checking'
          ? 'Preparing offline access…'
          : 'Ready offline'}
    </span>
  )
}

export function UpdateNotice() {
  const s = useStatus()
  const [dismiss, hide] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--notice-height', node.offsetHeight + 'px')
    const changes = new ResizeObserver(measure)
    measure()
    changes.observe(node)
    return () => {
      changes.disconnect()
      root.style.removeProperty('--notice-height')
    }
  }, [s, dismiss])
  if (s !== 'waiting' || dismiss) return null
  return (
    <div className="updateNotice" ref={ref}>
      <span role="status">{updateText}</span>
      <IconButton label="Dismiss update notice" onClick={() => hide(true)}>
        <X />
      </IconButton>
    </div>
  )
}

export function BrowserStorage({ install }: { install?: () => void }) {
  const s = useStatus()
  const [persist, keep] = useState<'unknown' | 'granted' | 'available' | 'denied' | 'unsupported'>(
    'unknown',
  )
  const [checking, setChecking] = useState(false)
  const [feedback, say] = useState('')
  const [standalone, installed] = useState(() => matchMedia('(display-mode: standalone)').matches)
  useEffect(() => {
    const media = matchMedia('(display-mode: standalone)')
    const refresh = () => installed(media.matches)
    const confirmed = () => installed(true)
    media.addEventListener('change', refresh)
    window.addEventListener('appinstalled', confirmed)
    if (navigator.storage?.persisted && typeof navigator.storage.persist === 'function')
      void navigator.storage
        .persisted()
        .then((value) => keep(value ? 'granted' : 'available'))
        .catch(() => keep('unsupported'))
    else keep('unsupported')
    return () => {
      media.removeEventListener('change', refresh)
      window.removeEventListener('appinstalled', confirmed)
    }
  }, [])
  const protect = async () => {
    try {
      keep((await navigator.storage.persist()) ? 'granted' : 'denied')
    } catch {
      keep('unsupported')
    }
  }
  const check = async () => {
    setChecking(true)
    say('')
    try {
      await checkForUpdate()
      say(
        status === 'unavailable'
          ? 'Offline launch is unavailable. Check site permissions and reload.'
          : registration?.installing
            ? 'Downloading the update…'
            : 'Update check complete.',
      )
    } catch {
      say('Could not check for updates. Reconnect and try again.')
    } finally {
      setChecking(false)
    }
  }
  return (
    <section className="deviceSettings" aria-label="Offline access">
      <h3>{standalone ? 'Installed app' : 'Offline access'}</h3>
      <p role="status">
        {s === 'waiting' ? (
          updateText
        ) : s === 'ready' ? (
          <>
            <CheckCircle2 /> Ready for offline launch. Files marked online-only still need a connection.
          </>
        ) : s === 'checking' ? (
          'Preparing the app for offline use…'
        ) : (
          'Offline launch is unavailable. Check site permissions and reload on a secure connection.'
        )}
      </p>
      <p role="status">
        {persist === 'granted'
          ? 'Persistent storage granted. You can still delete site data manually.'
          : persist === 'denied'
            ? 'The browser did not grant persistent storage. Keep separate backups.'
            : persist === 'unsupported'
              ? 'This browser manages storage automatically. Keep separate backups.'
              : persist === 'available'
                ? 'The browser can reclaim local storage when space runs low. Request protection for this site.'
                : 'Checking storage protection…'}
      </p>
      <div className="row wrap">
        {!standalone && install && (
          <button className="primary" onClick={install}>
            <Download />
            Install {brand.name}
          </button>
        )}
        {(persist === 'available' || persist === 'denied') && (
          <button className="secondary" onClick={() => void protect()}>
            Request persistent storage
          </button>
        )}
        {s !== 'waiting' && (
          <button className="secondary" disabled={checking} onClick={() => void check()}>
            <RefreshCw />
            {checking ? 'Checking…' : 'Check for updates'}
          </button>
        )}
      </div>
      {!standalone && !install && (
        <small>
          Use Install app or Add to Home screen in your browser menu if offered. Continue using this
          same browser profile and address to find your vaults.
        </small>
      )}
      {feedback && s !== 'waiting' && <small role="status">{feedback}</small>}
    </section>
  )
}
