import { useState, useMemo, useEffect, useRef } from 'react'
import { db } from '../../packages/storage/db.ts'
import { mergeParts, selectSections, type SectionChoice } from '../../packages/sync/merge.ts'
import type { Conflict } from '../../packages/types/index.ts'
import { Modal } from '../../packages/ui/controls.tsx'
import { id, errorText } from '../../packages/core/bytes.ts'
import { useData } from './hooks.ts'

interface Props {
  c: Conflict
  stale: boolean
  resolve: (type: 'mine' | 'theirs' | 'merge', text?: string) => Promise<void>
  close: () => void
}
export function Resolution({ c, stale, resolve, close }: Props) {
  const [session] = useState(id)
  const [selected, pick] = useState<Record<number, SectionChoice>>({})
  const parts = useMemo(() => mergeParts(c.base?.text ?? '', c.local.text, c.text ?? ''), [c])
  const proposed = selectSections(parts, selected, c.local.text)
  const [custom, edit] = useState<string>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [saving, change] = useState<'saving' | 'saved' | 'failed'>()
  const pending = useRef(Promise.resolve())
  const canMerge = c.remote && c.local.kind === 'note' && !c.local.deleted
  const draft = useData(
    async () =>
      canMerge
        ? (await db.versions(c.vault, c.id)).find(
            (d) => d.reason === 'Merge draft' && d.time >= c.time && d.id !== 'merge:' + session,
          )
        : undefined,
    [c.id, c.time],
    setError,
  )
  const update = (text: string, manual = true) => {
    if (manual) edit(text)
    change('saving')
    setError('')
    const write = pending.current.then(() => db.saveMergeDraft(c, session, text))
    pending.current = write.catch(() => {})
    const tail = pending.current
    void write.then(
      () => {
        if (tail === pending.current) change('saved')
      },
      (e) => {
        if (tail === pending.current) {
          change('failed')
          setError(errorText(e))
        }
      },
    )
  }
  const blocked = saving === 'saving' || saving === 'failed' || busy
  useEffect(() => {
    if (!blocked) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [blocked])
  const apply = async (type: 'mine' | 'theirs' | 'merge') => {
    if (stale || blocked) return
    setBusy(true)
    try {
      await resolve(type, custom ?? proposed)
      close()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Review conflict" close={() => !blocked && close()} wide>
      <b>{c.local.path}</b>
      <p>{c.message}</p>
      <p>
        Both versions are retained in history. Choosing a deleted copy sends the other version to trash.
      </p>
      {stale && (
        <p className="warning" role="alert">
          This conflict changed in another window. Your draft stays in version history. Close and reopen
          the conflict to compare the latest versions.
        </p>
      )}
      {canMerge && (
        <>
          {parts.map((p, i) =>
            'text' in p ? (
              <pre className="diff" key={i}>
                {p.text}
              </pre>
            ) : (
              <div className="stack" key={i}>
                <div className="compare">
                  <div>
                    On this device<pre className="diff">{p.mine}</pre>
                  </div>
                  <div>
                    On storage<pre className="diff">{p.theirs}</pre>
                  </div>
                </div>
                <div className="segments">
                  {(['mine', 'theirs', 'both'] as const).map((k) => (
                    <button
                      key={k}
                      disabled={busy || custom !== undefined}
                      onClick={() => {
                        const next = { ...selected, [i]: k }
                        pick(next)
                        update(selectSections(parts, next, c.local.text), false)
                      }}
                      aria-pressed={(selected[i] ?? 'mine') === k}
                      className={(selected[i] ?? 'mine') === k ? 'selected' : ''}
                    >
                      {k === 'mine'
                        ? 'Use local text'
                        : k === 'theirs'
                          ? 'Use stored text'
                          : 'Keep both'}
                    </button>
                  ))}
                </div>
              </div>
            ),
          )}
          <label className="field">
            Merged Markdown
            <textarea
              disabled={busy}
              rows={7}
              value={custom ?? proposed}
              onChange={(e) => update(e.target.value)}
            />
          </label>
          {custom === undefined && saving && (
            <div className="row wrap">
              <small role="status">
                {saving === 'saving'
                  ? 'Saving section choices…'
                  : saving === 'saved'
                    ? 'Saved as a draft. Choose Save merge to apply.'
                    : 'Copy your text before leaving. The draft could not be saved.'}
              </small>
              {saving === 'failed' && (
                <>
                  <button className="secondary" onClick={() => update(proposed, false)}>
                    Retry save
                  </button>
                  <button className="plain" onClick={close}>
                    Discard unsaved draft and close
                  </button>
                </>
              )}
            </div>
          )}
          {custom !== undefined ? (
            <div className="row wrap">
              <small role="status">
                {saving === 'saving'
                  ? 'Saving draft…'
                  : saving === 'saved'
                    ? 'Draft saved in version history.'
                    : 'Copy your text before leaving. The draft could not be saved.'}
              </small>
              {saving === 'failed' ? (
                <>
                  <button className="secondary" onClick={() => update(custom)}>
                    Retry save
                  </button>
                  <button className="plain" onClick={close}>
                    Discard unsaved draft and close
                  </button>
                </>
              ) : (
                <button
                  className="plain"
                  disabled={blocked}
                  onClick={() => {
                    edit(undefined)
                    change(undefined)
                  }}
                >
                  Return to section choices
                </button>
              )}
            </div>
          ) : (
            draft && (
              <button className="secondary" disabled={busy} onClick={() => update(draft.entry.text)}>
                Load earlier merge draft
              </button>
            )
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        {stale ? (
          <button className="secondary" disabled={blocked} onClick={close}>
            Close
          </button>
        ) : (
          <>
            <button className="secondary" disabled={blocked} onClick={() => apply('mine')}>
              {c.local.deleted ? 'Keep deleted' : 'Use local'}
            </button>
            <button className="secondary" disabled={blocked} onClick={() => apply('theirs')}>
              {c.remote ? 'Use remote' : 'Accept remote deletion'}
            </button>
            {canMerge && (
              <button className="primary" disabled={blocked} onClick={() => apply('merge')}>
                Save merge
              </button>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
