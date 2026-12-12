import { useRef, useState } from 'react'
import { fileProgress } from './file-progress.ts'
import { ArrowRight, FolderSync, ShieldCheck } from 'lucide-react'
import { db } from '../../packages/storage/db.ts'
import { Danger, Mark, Modal } from '../../packages/ui/controls.tsx'
import { errorText } from '../../packages/core/bytes.ts'
import type { Vault } from '../../packages/types/index.ts'
import { provider } from './capabilities.ts'
import { providerNames } from './Connect.tsx'

export function CopyTo({
  v,
  vaults,
  flush,
  select,
}: {
  v: Vault
  vaults: Vault[]
  flush: () => Promise<void>
  select: (v: Vault) => void
}) {
  const options = vaults.filter((t) => t.id !== v.id && t.connection && !t.migration)
  const [show, set] = useState(false),
    [target, pick] = useState(''),
    [message, say] = useState(''),
    [issue, fail] = useState('')
  const [busy, wait] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const prepare = async () => {
    const to = options.find((t) => t.id === target)
    if (!to?.connection || busy) return
    const c = to.connection
    wait(true)
    fail('')
    const ctl = (abort.current = new AbortController())
    try {
      await flush()
      const { stageCopy } = await import('../../packages/sync/migrate.ts')
      const result = await stageCopy(db, v.id, to.id, provider(c), {
        signal: ctl.signal,
        progress: fileProgress((i, n) => say('Preparing snapshot · ' + i + ' / ' + n)),
      })
      select(result)
    } catch (e) {
      fail(ctl.signal.aborted ? 'Copy cancelled. No provider files were changed.' : errorText(e))
    } finally {
      wait(false)
      say('')
    }
  }
  return (
    <>
      <h2 className="sectionTitle">
        <FolderSync />
        Copy to another storage location
      </h2>
      <p>
        Create an empty connected vault using Add vault. Switch back here to transfer a verified
        snapshot of your current files. The original and its history stay in place.
      </p>
      {options.length > 0 && (
        <button
          className="secondary"
          onClick={() => {
            set(true)
            pick('')
            fail('')
          }}
        >
          Choose destination
          <ArrowRight />
        </button>
      )}
      {show && (
        <Modal title="Prepare a vault copy" close={() => !busy && set(false)}>
          <p>
            Copy the current notes, folders and attachments from <strong>{v.name}</strong>. Sync and
            resolve conflicts first. Trash, history, credentials and AI permissions stay with the
            original.
          </p>
          <label className="field">
            Empty destination
            <select value={target} disabled={busy} onChange={(e) => pick(e.target.value)}>
              <option value="">Choose a vault</option>
              {options.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.name} · {providerNames[o.connection!.provider]} · {o.connection!.account}
                </option>
              ))}
            </select>
          </label>
          <Danger message={issue} />
          {message && <p role="status">{message}</p>}
          <div className="actions">
            <button className="plain" onClick={() => (busy ? abort.current?.abort() : set(false))}>
              Cancel
            </button>
            <button className="primary" disabled={!target || busy} onClick={prepare}>
              Prepare local snapshot
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

export function TransferReview({
  v,
  vaults,
  select,
}: {
  v: Vault
  vaults: Vault[]
  select: (v: Vault) => void
}) {
  const [busy, wait] = useState(false),
    [message, say] = useState(''),
    [issue, fail] = useState(''),
    [abandon, confirm] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const m = v.migration!,
    c = v.connection!,
    source = vaults.find((x) => x.id === m.source)
  const action = async (mode: 'copy' | 'activate' | 'leave') => {
    if (busy) return
    wait(true)
    fail('')
    say('')
    const ctl = (abort.current = new AbortController())
    const p = provider(c)
    try {
      const { verifyCopy, activateCopy, keepLocalCopy } = await import('../../packages/sync/migrate.ts')
      if (mode === 'leave') select(await keepLocalCopy(db, v.id))
      if (mode === 'activate') select(await activateCopy(db, v.id, p))
      if (mode === 'copy') {
        say('Checking destination…')
        await verifyCopy(db, v.id, p, {
          signal: ctl.signal,
          progress: (i, n) => say('Verified ' + i + ' / ' + n + ' files'),
        })
        say('Remote bytes match the snapshot.')
      }
    } catch (e) {
      fail(
        ctl.signal.aborted
          ? 'Transfer stopped. You can resume it. Previously uploaded files remain on the destination.'
          : errorText(e),
      )
    } finally {
      wait(false)
      abort.current = null
    }
  }
  return (
    <main className="transfer">
      <section className="page narrow stack">
        <Mark label />
        <h1>Review your vault copy</h1>
        <p>
          {m.count} files from <strong>{m.name}</strong> · Snapshot taken{' '}
          {new Date(m.started).toLocaleString()}
        </p>
        <p>
          Destination <strong>{v.name}</strong> · {providerNames[c.provider]} · {c.account}
        </p>
        <p>
          Keep the original unchanged until activation. We’ll check every file and folder again before
          opening the new vault. Your original stays available for recovery.
        </p>
        {m.verified && (
          <p className="notice">
            Verified {new Date(m.verified).toLocaleString()}. Activation checks the destination
            revisions once more.
          </p>
        )}
        {message && <p role="status">{message}</p>}
        <Danger message={issue} />
        <div className="row wrap">
          {busy ? (
            <button className="secondary" onClick={() => abort.current?.abort()}>
              Stop after current file
            </button>
          ) : (
            <>
              {m.verified && (
                <button className="primary" onClick={() => action('activate')}>
                  <ShieldCheck />
                  Activate new vault
                </button>
              )}
              <button className={m.verified ? 'secondary' : 'primary'} onClick={() => action('copy')}>
                {m.verified ? 'Verify again' : 'Copy and verify files'}
              </button>
              {source && (
                <button className="secondary" onClick={() => select(source)}>
                  Back to original
                </button>
              )}
              <button className="plain" onClick={() => confirm(true)}>
                Keep as a local copy
              </button>
            </>
          )}
        </div>
        {abandon && (
          <Modal title="Stop migration?" close={() => !busy && confirm(false)}>
            <p>
              The local snapshot will become an independent vault. Any files already transferred remain
              at the remote destination.
            </p>
            <div className="actions">
              <button className="plain" onClick={() => confirm(false)}>
                Go back
              </button>
              <button disabled={busy} className="primary" onClick={() => action('leave')}>
                Keep local copy
              </button>
            </div>
          </Modal>
        )}
      </section>
    </main>
  )
}
