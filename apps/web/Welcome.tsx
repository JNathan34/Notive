import { HostedAccount } from './HostedAccount.tsx'
import { hostedWeb, StorageStatus } from './hosted-services.tsx'
import { UpdateButton } from './NativeUpdates.tsx'
import { OfflineLabel } from './Availability.tsx'
import { fileProgress } from './file-progress.ts'
import { mobileHost } from '../../packages/providers/shell.ts'
import { useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ChevronRight,
  FolderPlus,
  Import,
  HardDrive,
  Server,
  ShieldCheck,
  Sun,
  Moon,
  FileArchive,
  FolderOpen,
  ArrowLeft,
  Check,
  WifiOff,
} from 'lucide-react'
import { Mark, IconButton, Modal, Danger } from '../../packages/ui/controls.tsx'
import { brand } from '../../packages/ui/brand.ts'
import { Landscape } from '../../packages/ui/Landscape.tsx'
import {
  bindNative,
  chooseNative,
  discardNative,
  onDesktop,
  type NativeChoice,
} from '../../packages/providers/native.ts'
import {
  bindFolder,
  chooseFolder,
  scanFolder,
  supportsFolders,
} from '../../packages/providers/directory.ts'
import { db } from '../../packages/storage/db.ts'
import type { Report } from '../../packages/storage/archive.ts'
import type { Remote, Vault } from '../../packages/types/index.ts'
import { errorText } from '../../packages/core/bytes.ts'
import { guide } from '../../packages/core/templates.ts'

function totals(report: Report) {
  const counts = new Map<string, number>()
  for (const { file } of report.items) counts.set(file.kind, (counts.get(file.kind) ?? 0) + 1)
  const label = (kind: string, singular = kind, plural = singular + 's') => {
    const n = counts.get(kind) ?? 0
    return n + ' ' + (n === 1 ? singular : plural)
  }
  return [
    label('note'),
    label('asset', 'attachment'),
    counts.has('canvas') ? label('canvas', 'canvas', 'canvases') : null,
    report.skipped.length + ' skipped',
  ]
    .filter(Boolean)
    .join(' · ')
}
const providers: { id: Remote; label: string; icon: ReactNode }[] = [
  {
    id: 'google',
    label: 'Google Drive',
    icon: (
      <svg viewBox="0 0 32 30" aria-hidden="true">
        <path fill="#0F9D58" d="M11 2L1 20l5 8L16 10z" />
        <path fill="#F6B704" d="M11 2h10l10 18H21z" />
        <path fill="#4285F4" d="M6 28l5-8h20l-5 8z" />
        <path fill="#188038" d="M11 2h10l-5 8z" />
        <path fill="#1967D2" d="M26 28l-5-8h10z" />
        <path fill="#137333" d="M1 20h10l-5 8z" />
      </svg>
    ),
  },
  {
    id: 'onedrive',
    label: 'OneDrive',
    icon: (
      <svg viewBox="0 0 32 24" aria-hidden="true">
        <path d="M5 11A11 11 0 0126 8L15 15Z" fill="#0364b8" />
        <path fill="#0078D4" d="M7 23a8.6 8.6 0 117-15l16 10-5 5z" />
        <path fill="#1490df" d="M14 12l8-3a7.5 7.5 0 115 14z" />
        <path fill="#28b7ef" d="M3 21l11-9 16 9q-1 2-6 2H8q-4 0-5-2" />
      </svg>
    ),
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    icon: (
      <svg viewBox="0 0 32 28" aria-hidden="true">
        <path
          fill="#0061ff"
          d="M8 0l8 5-8 5-8-5zm16 0l8 5-8 5-8-5zM8 10l8 5-8 5-8-5zm16 0l8 5-8 5-8-5zm-8 7l8 5-8 5-8-5z"
        />
      </svg>
    ),
  },
  { id: 'server', label: 'Self-hosted server', icon: <Server /> },
]
interface Props {
  vaults: Vault[]
  select: (v: Vault, focus?: string) => void
  connect: (r: Remote) => void
  dark: boolean
  toggleTheme: () => void
  back?: () => void
  lost?: boolean
}
export function Welcome({ vaults, select, connect, dark, toggleTheme, back, lost }: Props) {
  const [device, selectFolder] = useState<{
    handle?: FileSystemDirectoryHandle
    native?: NativeChoice
    name: string
    count: number
    skipped: number
  }>()
  const desktop = onDesktop()
  const mobile = !!mobileHost()
  const [step, setStep] = useState<'new' | 'import' | 'privacy' | null>(null)
  const [name, setName] = useState('My vault'),
    [intro, setIntro] = useState(true),
    [error, setError] = useState('')
  const [report, setReport] = useState<Report>(),
    [busy, setBusy] = useState(''),
    [persist, setPersist] = useState(!mobile && !desktop)
  const zip = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null),
    cancel = useRef<AbortController | null>(null)
  const release = () => {
    if (device?.native) void discardNative(db, device.native.id).catch((e) => setError(errorText(e)))
    selectFolder(undefined)
  }
  const close = () => {
    if (busy) {
      cancel.current?.abort()
      return
    }
    setStep(null)
    setError('')
    setReport(undefined)
    release()
  }
  const chooseDevice = async () => {
    setError('')
    setBusy('Checking folder…')
    try {
      if (desktop) {
        const native = await chooseNative(db)
        selectFolder({ ...native, native })
        setName(native.name)
        return
      }
      const handle = await chooseFolder()
      const report = await scanFolder(handle)
      selectFolder({
        handle,
        name: handle.name,
        count: report.entries.length,
        skipped: report.skipped.length,
      })
      setName(handle.name)
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(errorText(e))
    } finally {
      setBusy('')
    }
  }
  const start = async () => {
    if (busy) return
    setError('')
    setBusy('Saving vault…')
    try {
      if (persist && navigator.storage?.persist) await navigator.storage.persist().catch(() => false)
      if (device?.native) {
        select(await bindNative(db, name, device.native))
        return
      }
      if (device?.handle) {
        select(await bindFolder(db, name, device.handle))
        return
      }
      const items =
        report?.items ??
        (intro
          ? [{ file: { path: 'Getting started.md', kind: 'note' as const, text: guide(name) } }]
          : [])
      const v = await db.createVault(name, items, undefined, report?.settings)
      const first = items.find((i) => i.file.kind === 'note')
      select(v, first?.file.path)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy('')
    }
  }
  const scan = async (files: File[], directory: boolean) => {
    if (!files.length) return
    setError('')
    setReport(undefined)
    setBusy('Checking files…')
    const controller = (cancel.current = new AbortController())
    try {
      const { readZip, readFolder } = await import('../../packages/storage/archive.ts')
      const opts = {
        signal: controller.signal,
        progress: fileProgress((n, total) => setBusy(`Checking ${n} of ${total} files…`)),
      }
      const result = await (directory ? readFolder(files, opts) : readZip(files[0], opts))
      controller.signal.throwIfAborted()
      setReport(result)
      setName(
        directory ? files[0].webkitRelativePath.split('/')[0] : files[0].name.replace(/\.zip$/i, ''),
      )
    } catch (e) {
      setError(controller.signal.aborted ? 'Import cancelled. No changes made.' : errorText(e))
    } finally {
      cancel.current = null
      setBusy('')
    }
  }
  return (
    <main className="welcome">
      <header>
        <Mark label />
        <div className="row">
          {back && (
            <button className="plain" onClick={back}>
              <ArrowLeft /> Back to vault
            </button>
          )}
          <HostedAccount connect={connect} />
          <IconButton label={dark ? 'Use light mode' : 'Use dark mode'} onClick={toggleTheme}>
            {dark ? <Sun /> : <Moon />}
          </IconButton>
        </div>
      </header>
      <div className="welcomeSheet">
        <div className="cover">
          <Landscape />
          <div className="coverCopy">
            <h1>
              Your notes,
              <br />
              <em>in one place.</em>
            </h1>
            <p>
              Write, connect and find your ideas. <br />
              Keep them in Markdown, wherever you like.
            </p>
          </div>
        </div>
        <section className="startPanel">
          <div className="startCopy">
            <h2>{back ? 'Add a vault' : 'Welcome to ' + brand.name}</h2>
            <p>A vault is a folder for your notes and attachments.</p>
          </div>
          {lost && (
            <p role="alert" className="warning">
              Your previous vault is missing from this device. Import a backup or reconnect its storage
              location.
            </p>
          )}
          {vaults.length > 0 && (
            <div className="pickList savedVaults">
              {vaults.map((v) => (
                <button key={v.id} onClick={() => select(v)}>
                  <HardDrive />
                  {v.name}
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          <button
            className="primary start"
            onClick={() => {
              setName('My vault')
              setStep('new')
            }}
          >
            <FolderPlus />
            Create a local vault
            <ArrowRight />
          </button>
          <button className="secondary start" onClick={() => setStep('import')}>
            <Import />
            Import an existing vault
            <ChevronRight />
          </button>
          <>
            <div className="separator">Connect storage</div>
            <div className="pickList">
              {providers.map((p) => (
                <button
                  key={p.id}
                  onClick={() => connect(p.id)}
                  aria-label={p.label}
                  aria-describedby={
                    hostedWeb() && p.id !== 'server' ? 'storage-status-' + p.id : undefined
                  }
                >
                  <span className="providerIcon">{p.icon}</span>
                  {p.label}
                  <StorageStatus kind={p.id} />
                  <ChevronRight />
                </button>
              ))}
            </div>
          </>
        </section>
      </div>
      <footer>
        <span>
          <WifiOff />
          <OfflineLabel />
        </span>
        <div className={desktop || mobile ? 'nativeUpdateAction' : undefined}>
          <UpdateButton compact />
          <button className="plain" onClick={() => setStep('privacy')}>
            <ShieldCheck />
            Storage &amp; privacy
          </button>
        </div>
      </footer>
      {step === 'privacy' && (
        <Modal title="Storage & privacy" close={close}>
          <p>
            {desktop || mobile
              ? 'Local vaults use this app’s storage. Removing the app, clearing its data or running out of space can put the local copy at risk.'
              : 'Local vaults stay in this browser profile. Clearing site data, private browsing and device storage pressure can remove your local copy.'}{' '}
            The app has no advertising or analytics.
          </p>
          <p>
            Use Export vault regularly. Keep your verified ZIP somewhere separate. Markdown and
            attachments are readable by anyone with access to their storage.
          </p>
          <p>
            Connecting a provider lets the configured server process files and credentials for sync. AI
            clients require a separate connection and permission.
          </p>
          <div className="actions">
            <button className="primary" onClick={close}>
              Got it
            </button>
          </div>
        </Modal>
      )}
      {(step === 'new' || step === 'import') && (
        <Modal
          title={step === 'new' ? 'Create a local vault' : 'Import an existing vault'}
          close={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (step === 'new' || report) void start()
            }}
          >
            {step === 'import' && (
              <>
                <p>
                  {mobile
                    ? 'Choose a ZIP from Files. Keep folders inside the archive to preserve note paths and attachment links.'
                    : 'Choose an Obsidian or Markdown folder, or restore an exported ZIP.'}{' '}
                  We’ll make a separate copy and skip plugins and app settings.
                </p>
                <div className="row wrap">
                  <button
                    type="button"
                    className="secondary"
                    disabled={!!busy}
                    onClick={() => zip.current?.click()}
                  >
                    <FileArchive />
                    Choose ZIP
                  </button>
                  {!mobile && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={!!busy}
                      onClick={() => folder.current?.click()}
                    >
                      <FolderOpen />
                      Choose folder
                    </button>
                  )}
                </div>
                <input
                  type="file"
                  accept=".zip"
                  ref={zip}
                  hidden
                  onChange={(e) => {
                    void scan(Array.from(e.target.files ?? []), false)
                    e.target.value = ''
                  }}
                />
                {!mobile && (
                  <input
                    type="file"
                    ref={folder}
                    hidden
                    multiple
                    {...{ webkitdirectory: '' }}
                    onChange={(e) => {
                      void scan(Array.from(e.target.files ?? []), true)
                      e.target.value = ''
                    }}
                  />
                )}
                {report && (
                  <div className="notice">
                    <b>
                      <Check />
                      {report.verified ? 'Backup verified' : 'Import checked'}
                    </b>
                    <p>{totals(report)}</p>
                    {!!(report.skipped.length + report.warnings.length) && (
                      <details>
                        <summary>Review skipped files and warnings</summary>
                        {report.warnings.concat(report.skipped).map((s, i) => (
                          <div key={i}>{s}</div>
                        ))}
                      </details>
                    )}
                  </div>
                )}
              </>
            )}
            {(step === 'new' || report) && (
              <>
                <label className="field">
                  Vault name
                  <input
                    data-focus
                    required
                    maxLength={96}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                {step === 'new' &&
                  (desktop || (!mobile && supportsFolders())) &&
                  (device ? (
                    <div className="notice">
                      <strong>
                        {device.name} · {device.count} {device.count === 1 ? 'file' : 'files'} ·{' '}
                        {device.skipped} excluded
                      </strong>
                      <p>
                        This folder becomes primary storage. New files are written here. Review
                        replacements and deletions before they run. Use Import instead to leave an
                        existing vault untouched.
                      </p>
                      <button type="button" className="plain" onClick={release}>
                        Use app storage only
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      disabled={!!busy}
                      onClick={() => void chooseDevice()}
                    >
                      <FolderOpen />
                      Use a folder on this device
                    </button>
                  ))}
                {step === 'new' && !device && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={intro}
                      onChange={(e) => setIntro(e.target.checked)}
                    />
                    Include a getting started note
                  </label>
                )}
                {!desktop && !mobile && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={persist}
                      onChange={(e) => setPersist(e.target.checked)}
                    />
                    Ask this browser to keep local data
                  </label>
                )}
                <p className="warning">
                  {device
                    ? 'The app keeps a working copy. Approve pending changes before clearing app data.'
                    : 'Stored on this device. Clearing app data can erase local notes. Export a ZIP regularly.'}
                </p>
              </>
            )}
            <Danger message={error} />
            <div className="actions">
              <button
                type="button"
                className="plain"
                onClick={close}
                disabled={!!busy && !cancel.current}
              >
                Cancel
              </button>
              {(step === 'new' || report || busy) && (
                <button className="primary" disabled={!!busy || !name.trim()}>
                  {busy ||
                    (device
                      ? 'Open and sync this folder'
                      : report
                        ? 'Import as new vault'
                        : 'Create vault')}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </main>
  )
}
