import { useState, useRef, useEffect } from 'react'
import { DownloadCloud, X } from 'lucide-react'
import type { Entry, Vault } from '../../packages/types/index.ts'
import { db } from '../../packages/storage/db.ts'
import { provider } from './capabilities.ts'
import { SyncEngine } from '../../packages/sync/engine.ts'
import { errorText } from '../../packages/core/bytes.ts'
import { Danger } from '../../packages/ui/controls.tsx'

type Mode = NonNullable<Vault['attachmentMode']>
export function AttachmentPolicy({ value, choose }: { value?: Mode; choose: (m: Mode) => void }) {
  return (
    <label className="field">
      New attachments on this device
      <select value={value ?? 'all'} onChange={(e) => choose(e.target.value as Mode)}>
        <option value="all">Always download</option>
        <option value="large">Ask before downloading 8 MiB or more</option>
        <option value="manual">Download only when I choose</option>
      </select>
    </label>
  )
}
export function OfflineFiles({ files }: { files: Entry[] }) {
  const [transfer, update] = useState<{ done: number; total: number; file: string }>()
  const [problem, report] = useState('')
  const control = useRef<AbortController | null>(null)
  useEffect(() => () => control.current?.abort(), [])
  if (!files.length && !transfer) return null
  const download = async () => {
    if (control.current || !files.length) return
    const ctl = (control.current = new AbortController())
    report('')
    const total = files.reduce((n, f) => n + (f.size ?? 0), 0)
    let done = 0
    try {
      const vault = await db.vault(files[0].vault)
      const c = vault.connection
      if (!c) throw Error('Reconnect this vault to its primary storage.')
      const engine = new SyncEngine(db, vault.id, provider(c))
      for (const [index, f] of files.entries()) {
        ctl.signal.throwIfAborted()
        const label = index + 1 + ' / ' + files.length + ' · ' + f.path
        update({ file: label, done, total })
        await engine.download(f, {
          signal: ctl.signal,
          progress: (received) => update({ file: label, done: done + received, total }),
        })
        done += f.size ?? 0
      }
    } catch (e) {
      report(ctl.signal.aborted ? 'Download cancelled. Verified files remain available.' : errorText(e))
    } finally {
      control.current = null
      update(undefined)
    }
  }
  const size = files.reduce((n, f) => n + (f.size ?? 0), 0)
  return (
    <div className="stack">
      {transfer ? (
        <>
          <div className="row">
            <small className="trim grow" role="status">
              {transfer.file}
            </small>
            <button className="plain" onClick={() => control.current?.abort()}>
              <X />
              Cancel
            </button>
          </div>
          <progress value={transfer.done} max={transfer.total || 1} aria-label="Attachment download" />
        </>
      ) : (
        <>
          <p>
            {files.length} online-only {files.length === 1 ? 'attachment' : 'attachments'} ·{' '}
            {size >= 1048576 ? (size / 1048576).toFixed(1) + ' MiB' : Math.ceil(size / 1024) + ' KiB'}
          </p>
          <button className="secondary" onClick={() => void download()}>
            <DownloadCloud />
            {files.length === 1 ? 'Save offline' : 'Save all offline'}
          </button>
          <small>
            Saving offline keeps a verified copy here for previews, edits and exports. Files over 96 MiB
            require a separate copy from primary storage.
          </small>
        </>
      )}
      <Danger message={problem} />
    </div>
  )
}
