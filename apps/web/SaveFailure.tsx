import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Modal } from '../../packages/ui/controls.tsx'
import { errorText } from '../../packages/core/bytes.ts'
import { leaf } from '../../packages/security/paths.ts'
import type { Drafts } from './hooks.ts'

interface Props {
  drafts: Drafts
  current: string | undefined
  error: (text: string) => void
}

export function SaveFailure({ drafts, current, error }: Props) {
  const [review, open] = useState(false)
  const [saving, write] = useState(false)
  const [problem, report] = useState('')
  const unsaved = Array.from(drafts.map.values()).filter((d) => d.failed)
  const first = unsaved[0]
  if (!first) return null
  const several = unsaved.length > 1
  const choose = several || first.base.id !== current
  const sameReason = unsaved.every((d) => d.failed === first.failed)
  const copy = async (path: string, text: string) => {
    if (saving) return
    write(true)
    report('')
    try {
      const { download } = await import('../../packages/storage/archive.ts')
      await download(new Blob([text]), leaf(path))
    } catch (e) {
      if (review) report(errorText(e))
      else error(errorText(e))
    } finally {
      write(false)
    }
  }
  return (
    <>
      <div role="alert" className="error saveFailure">
        <div className="saveReason">
          <AlertTriangle />
          <span>
            {sameReason
              ? first.failed
              : 'Some files could not be saved. Save a copy of each before closing.'}
          </span>
        </div>
        <button className="plain" disabled={saving} onClick={() => drafts.retry()}>
          {several ? 'Retry all' : 'Retry'}
        </button>
        <button
          className="secondary"
          disabled={saving}
          onClick={(event) => {
            if (choose) {
              event.currentTarget.focus({ preventScroll: true })
              report('')
              open(true)
            } else void copy(first.base.path, first.value)
          }}
        >
          {several ? 'Save copies (' + unsaved.length + ')' : choose ? 'Review file' : 'Save a copy'}
        </button>
      </div>
      {review && (
        <Modal
          title={several ? 'Unsaved files' : 'Unsaved file'}
          close={() => {
            if (!saving) open(false)
          }}
        >
          <p>
            Choose a separate location for {several ? 'each copy' : 'the copy'}. Check the saved{' '}
            {several ? 'files' : 'file'} before you close Notive. Making a copy does not save the edits
            to your vault.
          </p>
          {unsaved.map((d) => (
            <div role="group" className="draftCopy" key={d.base.id} aria-label={d.base.path}>
              <div>
                <bdi>{d.base.path}</bdi>
                {!sameReason && <p>{d.failed}</p>}
              </div>
              <button
                className="secondary"
                disabled={saving}
                onClick={() => void copy(d.base.path, d.value)}
              >
                Save a copy
              </button>
            </div>
          ))}
          {saving && <p role="status">Preparing a copy…</p>}
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
        </Modal>
      )}
    </>
  )
}
