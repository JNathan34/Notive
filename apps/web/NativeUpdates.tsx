import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleCheck, CloudDownload, FolderOpen, RefreshCw, X } from 'lucide-react'
import { Modal, IconButton } from '../../packages/ui/controls.tsx'
import { canUpdate, installedVersion, installVerified } from '../../packages/providers/app-updates.ts'
import {
  latest,
  offlineUpdate,
  updateFile,
  downloadUpdate,
  type Installed,
  type SignedUpdate,
} from '../../packages/security/updates.ts'
import updateKey from '../../packages/security/update-public.txt?raw'
import './updates.css'

const key = updateKey.trim()
const autoKey = 'notive:updates:auto'
const checkedKey = 'notive:updates:last'
const names = {
  'windows-x64': 'Windows x64',
  'windows-arm64': 'Windows ARM64',
  'android-review': 'Android · private APK',
  'android-play': 'Android · Google Play',
}
const day = 86400000
const read = (name: string) => {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}
const save = (name: string, value: string) => {
  try {
    localStorage.setItem(name, value)
    return true
  } catch {
    return false
  }
}
const openEvent = 'notive-open-updates'
const openUpdates = () => window.dispatchEvent(new Event(openEvent))
const ready = () =>
  !document.querySelector('[data-native-pending="true"],.desk progress,.desk [aria-busy="true"]')
const saveWork = 'Wait for all saves and transfers to finish. Resolve any failed saves before updating.'

export function UpdateButton({ compact = false }: { compact?: boolean }) {
  if (!canUpdate()) return null
  return (
    <button className={compact ? 'plain' : 'secondary'} onClick={openUpdates}>
      <RefreshCw />
      {compact ? 'Updates' : 'Check for updates'}
    </button>
  )
}

export function NativeUpdates() {
  const [client, setClient] = useState<Installed>()
  const [automatic, setAutomatic] = useState(() => read(autoKey) === '1')
  const [last, setLast] = useState(() => Number(read(checkedKey)) || 0)
  const [open, toggle] = useState(false)
  const [notice, show] = useState(false)
  const [item, publish] = useState<SignedUpdate>()
  const [status, report] = useState('')
  const [error, warn] = useState('')
  const [job, busy] = useState<'check' | 'record' | 'download' | 'install'>()
  const [progress, count] = useState(0)
  const [payload, stage] = useState<Uint8Array>()
  const [safe, allow] = useState(false)
  const running = useRef<AbortController | null>(null)
  const native = useRef(false)
  const banner = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const recordPicker = useRef<HTMLInputElement>(null)
  const previous = useRef(0)
  const check = useCallback(async (background = false) => {
    if (running.current || native.current) return
    const current = new AbortController()
    running.current = current
    busy('check')
    previous.current = Date.now()
    warn('')
    report('')
    stage(undefined)
    count(0)
    const timer = window.setTimeout(() => current.abort('timeout'), 12000)
    try {
      const installed = await installedVersion()
      setClient(installed)
      if (!navigator.onLine) throw Error('offline')
      const answer = await latest(installed, key, current.signal)
      current.signal.throwIfAborted()
      const checked = Date.now()
      save(checkedKey, String(checked))
      setLast(checked)
      publish(answer.status === 'available' ? answer.item : undefined)
      show(answer.status === 'available' && background)
      report(
        answer.status === 'unpublished'
          ? 'No update has been published for this app.'
          : answer.status === 'current'
            ? 'You’re up to date.'
            : 'A verified update is available.',
      )
    } catch (e) {
      publish(undefined)
      show(false)
      if (!background && !current.signal.aborted)
        warn(
          e instanceof Error && e.message.startsWith('This update')
            ? e.message
            : 'Could not check for updates. Check your connection and try again.',
        )
      else if (!background && current.signal.reason === 'timeout')
        warn('The update check timed out. Please try again.')
    } finally {
      window.clearTimeout(timer)
      if (running.current === current) {
        running.current = null
        busy(undefined)
      }
    }
  }, [])
  useEffect(() => {
    if (!canUpdate()) return
    const openPanel = () => {
      if (document.querySelector('dialog[open]')) return
      toggle(true)
      show(false)
      if (!running.current && !native.current) void check()
    }
    window.addEventListener(openEvent, openPanel)
    return () => {
      window.removeEventListener(openEvent, openPanel)
      running.current?.abort()
    }
  }, [check])
  useEffect(() => {
    if (!canUpdate() || !automatic || open) return
    const schedule = () => {
      const now = Date.now()
      if (!navigator.onLine || document.hidden || document.querySelector('dialog[open]') || !ready())
        return
      if (
        (last <= now && now - last < day) ||
        (previous.current <= now && now - previous.current < 3600000)
      )
        return
      void check(true)
    }
    const timer = window.setTimeout(schedule, 5000)
    const poll = window.setInterval(schedule, 3600000)
    document.addEventListener('visibilitychange', schedule)
    window.addEventListener('online', schedule)
    return () => {
      window.clearInterval(poll)
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
      window.removeEventListener('online', schedule)
    }
  }, [automatic, last, open, check])
  useEffect(() => {
    if (!open) return
    const sync = () => allow(ready())
    const watcher = new MutationObserver(sync)
    watcher.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-native-pending', 'aria-busy'],
    })
    sync()
    return () => watcher.disconnect()
  }, [open])
  useEffect(() => {
    const node = banner.current
    if (!node) return
    const root = document.documentElement
    const measure = () => root.style.setProperty('--notice-height', node.offsetHeight + 'px')
    const watcher = new ResizeObserver(measure)
    watcher.observe(node)
    measure()
    return () => {
      watcher.disconnect()
      root.style.removeProperty('--notice-height')
    }
  }, [notice, item])
  const close = () => {
    if (native.current) return
    running.current?.abort()
    toggle(false)
    stage(undefined)
    warn('')
    report('')
  }
  const fromFile = async (file: File) => {
    if (!client || running.current || native.current) return
    const operation = new AbortController()
    running.current = operation
    warn('')
    report('')
    publish(undefined)
    stage(undefined)
    busy('record')
    try {
      const result = await offlineUpdate(file, client, key)
      if (!operation.signal.aborted) {
        publish(result)
        report('Verified offline record. Select your installer to continue.')
      }
    } catch (e) {
      if (!operation.signal.aborted)
        warn(
          e instanceof Error && /^(This (update|package)|Choose the small)/.test(e.message)
            ? e.message
            : 'Could not open this update record. Please choose the matching JSON file.',
        )
    } finally {
      if (running.current === operation) {
        running.current = null
        busy(undefined)
      }
    }
  }
  const download = async (file?: File) => {
    if (!item || !client || running.current || native.current) return
    const operation = new AbortController()
    running.current = operation
    const timer = window.setTimeout(() => operation.abort('timeout'), 120000)
    busy('download')
    warn('')
    report('')
    count(0)
    try {
      const data = await downloadUpdate(item, client, key, operation.signal, count, file)
      operation.signal.throwIfAborted()
      stage(data)
      report('The signature, size and contents match this release.')
    } catch (e) {
      if (operation.signal.aborted && operation.signal.reason !== 'timeout')
        report('Download cancelled.')
      else
        warn(
          e instanceof Error &&
            (e.message.startsWith('This update') || e.message.startsWith('Choose the matching'))
            ? e.message
            : 'Could not download the update. Reconnect and try again.',
        )
    } finally {
      window.clearTimeout(timer)
      if (running.current === operation) {
        running.current = null
        busy(undefined)
      }
    }
  }
  const apply = async () => {
    if (!item || (!payload && item.release.delivery !== 'play') || running.current || native.current)
      return
    if (!ready()) {
      warn(saveWork)
      return
    }
    native.current = true
    document.documentElement.dataset.installingUpdate = 'true'
    busy('install')
    warn('')
    report('')
    try {
      const message = await installVerified(item, payload ?? new Uint8Array())
      report(message)
    } catch (e) {
      warn(
        e === 'Close other Notive windows before installing.'
          ? e
          : 'The app could not open this update. Check your device permissions and try again. Your current version is unchanged.',
      )
    } finally {
      delete document.documentElement.dataset.installingUpdate
      native.current = false
      busy(undefined)
    }
  }
  if (!canUpdate()) return null
  const release = item?.release
  const current = client ? client.version + ' · build ' + client.build : import.meta.env.NOTIVE_VERSION
  return (
    <>
      {notice && release && (
        <div className="updateNotice" ref={banner}>
          <span role="status">Notive {release.version} is available.</span>
          <button
            className="plain reviewUpdate"
            onClick={() => {
              toggle(true)
              show(false)
            }}
          >
            Review update
          </button>
          <IconButton label="Dismiss update notice" onClick={() => show(false)}>
            <X />
          </IconButton>
        </div>
      )}
      {open && (
        <Modal title="App updates" close={close}>
          <section className="appUpdates">
            <div className="updateCurrent">
              <div className="updateIcon">
                <RefreshCw aria-hidden="true" />
              </div>
              <div>
                <strong>Notive {current}</strong>
                <p>{client ? names[client.target] : 'Installed app'}</p>
              </div>
            </div>
            {release && (
              <div className="updateRelease">
                <h3>
                  Version {release.version} · build {release.build}
                </h3>
                <p>{release.notes}</p>
                {release.delivery !== 'play' && (
                  <p>
                    {(release.size / 1048576).toFixed(1)} MiB ·{' '}
                    {release.delivery === 'private' ? 'Private installer' : 'Download from Notive'}
                  </p>
                )}
              </div>
            )}
            <div role="status" aria-live="polite">
              {job === 'check'
                ? 'Checking for updates…'
                : job === 'record'
                  ? 'Verifying update record…'
                  : job === 'download'
                    ? 'Verifying update…'
                    : job === 'install'
                      ? 'Opening installer…'
                      : status}
            </div>
            {error && (
              <p role="alert" className="warning">
                {error}
              </p>
            )}
            {job === 'download' && release && (
              <progress aria-label="Update progress" max={release.size} value={progress} />
            )}
            {release &&
              !job &&
              (release.delivery === 'play' || payload ? (
                <>
                  <p>
                    {!safe
                      ? saveWork
                      : release.delivery === 'play'
                        ? 'Save your work before updating in Google Play. Your local vaults stay on this device.'
                        : release.target === 'android-review'
                          ? 'Save a backup first. Android may ask you to allow installs from Notive. You can turn this off again after the update.'
                          : 'Save a backup and close other Notive windows first. The installer will close the app. Your vaults stay on this device.'}
                  </p>
                  <button className="primary" disabled={!safe} onClick={() => void apply()}>
                    <CircleCheck />
                    {release.delivery === 'play'
                      ? 'Open Google Play'
                      : release.target === 'android-review'
                        ? 'Install update'
                        : 'Install and restart'}
                  </button>
                </>
              ) : release.delivery === 'private' ? (
                <>
                  <p>
                    Choose <strong>{updateFile(release)}</strong> from the private release package.
                    Verification runs on this device.
                  </p>
                  <input
                    ref={picker}
                    type="file"
                    hidden
                    accept={release.target === 'android-review' ? '.apk' : '.exe'}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void download(file)
                    }}
                  />
                  <button className="primary" onClick={() => picker.current?.click()}>
                    <FolderOpen />
                    Choose installer
                  </button>
                </>
              ) : (
                <button className="primary" onClick={() => void download()}>
                  <CloudDownload />
                  Download update
                </button>
              ))}
            {job === 'download' ? (
              <button className="secondary" onClick={() => running.current?.abort()}>
                Cancel download
              </button>
            ) : (
              !payload && (
                <button className="secondary" disabled={!!job} onClick={() => void check()}>
                  <RefreshCw />
                  Check again
                </button>
              )
            )}
            {client && client.target !== 'android-play' && !payload && !job && !release && (
              <div className="offlineUpdate">
                <input
                  ref={recordPicker}
                  type="file"
                  hidden
                  accept=".json,application/json"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void fromFile(file)
                  }}
                />
                <button className="plain" onClick={() => recordPicker.current?.click()}>
                  <FolderOpen />
                  Open offline update
                </button>
                <p className="updateHint">
                  Choose <strong>{client.target}.json</strong> supplied with your private installer.
                </p>
              </div>
            )}
            <label className="updateAuto">
              <input
                type="checkbox"
                checked={automatic}
                onChange={(e) => {
                  const enabled = e.target.checked
                  if (save(autoKey, enabled ? '1' : '0')) setAutomatic(enabled)
                  else warn('Could not save your update preference on this device.')
                }}
              />
              Check automatically once a day
            </label>
            <p className="updateHint">
              Checks contact notive.plexpoint.uk for this platform. They send no notes or account
              details. You choose when to install.
            </p>
            {last > 0 && last <= Date.now() && (
              <small>Last checked {new Date(last).toLocaleString()}</small>
            )}
          </section>
        </Modal>
      )}
    </>
  )
}
