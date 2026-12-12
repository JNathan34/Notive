import { useState, useMemo } from 'react'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import { analyse, setProperties } from '../../packages/core/markdown.ts'
import { errorText } from '../../packages/core/bytes.ts'
import { db, change } from '../../packages/storage/db.ts'
import type { Entry } from '../../packages/types/index.ts'
import { RevisionDiff } from './FileActions.tsx'

type Kind = 'text' | 'number' | 'boolean' | 'list' | 'remove'
function kind(value: unknown): Kind | undefined {
  if (typeof value === 'string') return 'text'
  if (typeof value === 'number' && Number.isFinite(value)) return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' && !/[\r\n]/.test(v)))
    return 'list'
}
function typed(mode: Kind, raw: string) {
  if (mode === 'remove') return null
  if (mode === 'number') {
    const number = Number(raw)
    if (!raw.trim() || !Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER)
      throw Error('Choose a valid number.')
    return number
  }
  if (mode === 'list') return raw.split(/\r?\n/g).filter((line) => !!line)
  if (mode === 'boolean') return raw === 'true'
  return raw
}
export function Properties({
  file,
  close,
  done,
}: {
  file: Entry
  close: () => void
  done: () => void
}) {
  const { properties, warning } = useMemo(() => analyse(file.text), [file])
  const [existing, choose] = useState(''),
    [name, rename] = useState(''),
    [value, edit] = useState('')
  const [format, mode] = useState<Kind>('text')
  const [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const select = (key: string) => {
    choose(key)
    rename(key)
    fail('')
    const data = properties[key]
    mode(kind(data) ?? 'text')
    edit(Array.isArray(data) ? data.join('\n') : String(data ?? ''))
  }
  const key = name.trim()
  const proposal = useMemo(() => {
    if (!key || warning) return
    if (!existing && Object.hasOwn(properties, key))
      return { error: 'Choose this property from the list to edit it.' }
    try {
      const next = typed(format, value)
      if (existing && JSON.stringify(properties[key]) === JSON.stringify(next)) return
      return { text: setProperties(file.text, { [key]: next }) }
    } catch (e) {
      return { error: errorText(e) }
    }
  }, [key, format, value, existing, file, properties, warning])
  const save = async () => {
    if (busy || !proposal?.text) return
    wait(true)
    fail('')
    try {
      await db.commit(file.vault, [change(file, { text: proposal.text })], 'Edit property')
      done()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="Edit properties" wide close={() => !busy && close()}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <p>
          Properties are saved as YAML at the top of this Markdown file. Check the preview for
          formatting changes. Use Source for nested objects and custom YAML.
        </p>
        {warning ? (
          <p className="warning">{warning}</p>
        ) : (
          <>
            <label className="field">
              Property
              <select value={existing} onChange={(e) => select(e.target.value)}>
                <option value="">Add a property</option>
                {Object.entries(properties).map(([k, v]) => (
                  <option key={k} disabled={!kind(v) || !k} value={k}>
                    {k}
                    {!kind(v) ? ' · edit in Source' : ''}
                  </option>
                ))}
              </select>
            </label>
            {!existing && (
              <label className="field">
                Name
                <input
                  data-focus
                  value={name}
                  maxLength={96}
                  placeholder="aliases, tags, status…"
                  onChange={(e) => {
                    rename(e.target.value)
                    if (!value && ['aliases', 'tags'].includes(e.target.value.trim())) mode('list')
                  }}
                  required
                />
              </label>
            )}
            <label className="field">
              Type
              <select
                value={format}
                onChange={(e) => {
                  mode(e.target.value as Kind)
                  if (e.target.value === 'boolean' && value !== 'true') edit('false')
                }}
              >
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="boolean">True or false</option>
                <option value="list">List</option>
                {existing && <option value="remove">Remove this property</option>}
              </select>
            </label>
            {format === 'boolean' ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={value === 'true'}
                  onChange={(e) => edit(String(e.target.checked))}
                />
                True
              </label>
            ) : (
              format !== 'remove' && (
                <label className="field">
                  {format === 'list' ? 'Values, one per line' : 'Value'}
                  <textarea
                    rows={format === 'list' ? 4 : 2}
                    value={value}
                    maxLength={16384}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
              )
            )}
            {proposal?.text && (
              <>
                <small>Proposed changes</small>
                <RevisionDiff a={file.text} b={proposal.text} />
              </>
            )}
          </>
        )}
        <Danger message={error || proposal?.error || ''} />
        <div className="actions">
          <button type="button" className="plain" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className={format === 'remove' ? 'destructive' : 'primary'}
            disabled={busy || !proposal?.text}
          >
            {format === 'remove' ? 'Remove property' : 'Save property'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
