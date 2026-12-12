import { useMemo, useState } from 'react'
import { FileText, Link2, Plus } from 'lucide-react'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import type { Entry } from '../../packages/types/index.ts'
import type { Summary } from '../../packages/search/project.ts'
import { fold, leaf, title } from '../../packages/security/paths.ts'
import { repairedText } from '../../packages/core/markdown.ts'
import { db } from '../../packages/storage/db.ts'
import { errorText } from '../../packages/core/bytes.ts'

type Issue = Summary['missing'][number]
export interface Repair {
  source: Entry
  issue: Issue
}
function options(files: Entry[], issue: Issue, query: string) {
  const candidates = new Set(issue.options)
  const goal = fold(title(issue.target)),
    q = fold(query.trim())
  const chunks = new Set(goal.match(/[\p{L}\p{N}]{2,}/gu) ?? [])
  const ranked: { file: Entry; score: number }[] = []
  for (const file of files) {
    if (file.deleted || file.kind === 'folder' || (q && !fold(file.path).includes(q))) continue
    const name = fold(title(file.path))
    const exact = candidates.has(file.id)
    let score = exact ? 100 : name === goal ? 90 : name.includes(goal) || goal.includes(name) ? 30 : 0
    for (const word of chunks) if (name.includes(word)) score += 10
    if (name.startsWith(goal.slice(0, 3))) score += 5
    if (!q && !score) continue
    ranked.push({ file, score })
  }
  return ranked.sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path)).slice(0, 35)
}
export function RepairLink({
  value,
  files,
  close,
  create,
  done,
}: {
  value: Repair
  files: Entry[]
  close: () => void
  create: () => void
  done: () => void
}) {
  const { source, issue } = value,
    { ref } = issue
  const [q, search] = useState(''),
    [target, choose] = useState<Entry>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const matches = useMemo(() => options(files, issue, q), [files, issue, q])
  const patch = useMemo(() => {
    if (!target) return
    try {
      const body = repairedText(source, ref, target)
      const from = body.lastIndexOf('\n', ref.from) + 1,
        to = body.indexOf('\n', ref.from)
      return { line: body.slice(from, to < 0 ? undefined : to) }
    } catch (e) {
      return { error: errorText(e) }
    }
  }, [source, ref, target])
  const apply = async () => {
    if (!target || !patch?.line || busy) return
    wait(true)
    try {
      await db.repairLink(source, ref, target)
      done()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title={issue.options.length ? 'Choose the linked file' : 'Repair a link'}
      close={() => !busy && close()}
    >
      <p>
        <strong>{leaf(source.path)}</strong> refers to <b>{issue.target}</b>. Choose a file to update
        only this reference.
      </p>
      {target ? (
        <>
          <p>Destination · {target.path}</p>
          {patch?.line && <pre className="diff">{patch.line}</pre>}
          <Danger message={error || patch?.error || ''} />
          <div className="actions">
            <button
              className="plain"
              disabled={busy}
              onClick={() => {
                choose(undefined)
                fail('')
              }}
            >
              Choose another
            </button>
            <button className="primary" disabled={busy || !patch?.line} onClick={() => void apply()}>
              <Link2 />
              Update this link
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="field">
            Find a file
            <input
              data-focus
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder="Search by folder or filename"
            />
          </label>
          {!!matches.length && (
            <div className="menu">
              {matches.map(({ file }) => (
                <button key={file.id} onClick={() => choose(file)}>
                  <FileText />
                  {file.path}
                </button>
              ))}
            </div>
          )}
          {!matches.length && (
            <p>{q ? 'No files found.' : 'Enter part of a filename to find a match.'}</p>
          )}
          {!issue.options.length &&
            (!ref.embed || !/\.\w+$/u.test(ref.target) || /\.md$/i.test(ref.target)) && (
              <button className="secondary" onClick={create}>
                <Plus />
                Create the missing note
              </button>
            )}
        </>
      )}
    </Modal>
  )
}
