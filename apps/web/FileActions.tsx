import { useState, type ReactNode } from 'react'
import {
  Archive,
  ArrowRight,
  Copy,
  Download,
  FilePlus2,
  FolderInput,
  FolderPlus,
  History,
  MoveRight,
  Palette,
  PanelRightOpen,
  Pencil,
  Pin,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react'
import { diffLines } from 'diff'
import { Modal, Danger } from '../../packages/ui/controls.tsx'
import { colours } from '../../packages/ui/brand.ts'
import { change, db } from '../../packages/storage/db.ts'
import {
  folderOf,
  inside,
  join,
  leaf,
  notePath,
  segment,
  title,
} from '../../packages/security/paths.ts'
import { renderTemplate, templates } from '../../packages/core/templates.ts'
import { errorText, mediaType } from '../../packages/core/bytes.ts'
import type { Entry, Vault, Snapshot } from '../../packages/types/index.ts'
import { OfflineFiles } from './Offline.tsx'
import { useData, type Drafts } from './hooks.ts'
export type Operation =
  | 'create'
  | 'folder'
  | 'menu'
  | 'rename'
  | 'move'
  | 'history'
  | 'colour'
  | 'purge'
  | 'trash'
  | 'template'
export type Action = { op: Operation; files?: Entry[]; folder?: string; name?: string; text?: string }
export interface Commands {
  vault: Vault
  files: Entry[]
  drafts: Drafts
  open: (f: Entry) => void
  close: () => void
  action: (cmd: Action) => void
  split: (f: Entry) => void
  report: (msg: string) => void
  backup: (folder?: string) => Promise<void>
}
export function RevisionDiff({ a, b }: { a: string; b: string }) {
  if (a.length + b.length > 300000)
    return <p>Large revision. Preview the saved text below and download a copy before restoring.</p>
  const changes = diffLines(a, b, { timeout: 1000 })
  return (
    <pre className="diff">
      {changes?.map((d, i) => (
        <span key={i} className={d.added ? 'added' : d.removed ? 'removed' : ''}>
          {d.value}
        </span>
      )) ?? 'Comparison timed out. Both versions are retained.'}
    </pre>
  )
}
function HistoryView({
  file,
  restore,
  onError,
}: {
  file: Entry
  restore: (s: Snapshot) => void
  onError: (s: string) => void
}) {
  const revisions = useData(() => db.versions(file.vault, file.id), [file.id], onError)
  const [which, choose] = useState(''),
    s = revisions?.find((r) => r.id === which) ?? revisions?.[0]
  if (!s) return <p>{revisions ? 'There are no previous versions yet.' : 'Loading versions…'}</p>
  return (
    <>
      <label className="field">
        Saved before
        <select value={s.id} onChange={(e) => choose(e.target.value)}>
          {revisions?.map((r) => (
            <option key={r.id} value={r.id}>
              {new Date(r.time).toLocaleString()} · {r.reason}
            </option>
          ))}
        </select>
      </label>
      <p>
        Restoring replaces the current content. You can return to this version from history. Removed
        lines are red, additions are green.
      </p>
      {file.kind !== 'asset' && (
        <>
          <RevisionDiff a={file.text} b={s.entry.text} />
          <details>
            <summary>Previous content</summary>
            <pre className="diff">{s.entry.text}</pre>
          </details>
        </>
      )}
      <button className="primary" onClick={() => restore(s)}>
        <Undo2 />
        Restore this version
      </button>
    </>
  )
}
export async function saveOne(f: Entry) {
  if (f.deferred) throw Error('Open this file and choose Save offline before downloading.')
  const { download } = await import('../../packages/storage/archive.ts')
  const blob = f.blob ? await db.blob(f.vault, f.blob) : new Blob([f.text], { type: mediaType(f.path) })
  await download(blob, leaf(f.path))
}
export function FileActions({ task, commands: c }: { task: Action; commands: Commands }) {
  const { vault, files, open, close, action, drafts, report, backup } = c
  const { op } = task,
    refs = task.files ?? [],
    f = refs[0],
    single = refs.length === 1
  const deferred = files.filter((item) => item.deferred && refs.some((ref) => ref.id === item.id))
  const [name, setName] = useState(
    task.name ?? (op === 'rename' ? (f.kind === 'note' ? title(f.path) : leaf(f.path)) : ''),
  )
  const [folder, setFolder] = useState(task.folder ?? (f ? folderOf(f.path) : ''))
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [colour, paint] = useState(vault.colours[f?.id] ?? colours[0]),
    [icon, setIcon] = useState(vault.icons[f?.id] ?? '')
  const [template, pick] = useState('Daily planning'),
    [variables, setVars] = useState<Record<string, string>>({})
  const custom = files.filter((e) => !e.deleted && e.kind === 'note' && inside(e.path, 'Templates'))
  const body = custom.find((e) => e.id === template)?.text ?? templates[template] ?? ''
  const fields = [
    ...new Set(
      [...body.matchAll(/\{\{([\w -]{1,64})\}\}/g)]
        .map((m) => m[1])
        .filter((x) => !['date', 'time', 'title', 'folder', 'vault'].includes(x)),
    ),
  ]
  const preview = renderTemplate(body, {
    title: name || 'Untitled',
    folder,
    vault: vault.name,
    ...variables,
  })
  const headings: Record<Operation, string> = {
    create: 'New note',
    folder: 'New folder',
    menu: single ? leaf(f.path) : refs.length + ' selected',
    rename: 'Rename ' + (f?.kind ?? ''),
    move: 'Move to folder',
    history: 'Version history',
    colour: 'Folder appearance',
    purge: 'Permanently delete',
    trash: 'Move to trash?',
    template: 'New from template',
  }
  const perform = async (run: () => Promise<unknown>, success?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await drafts.flush()
      await run()
      close()
      if (success) report(success)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const next = (target: Operation) => action({ ...task, op: target })
  const fresh = async (e: Entry) => {
    const current = await db.files.get(e.id)
    if (!current || current.vault !== vault.id || current.deleted !== e.deleted)
      throw Error('This file changed. Reopen the menu.')
    return current
  }
  const menu = (label: string, glyph: ReactNode, click: () => void, danger = false) => (
    <button type="button" disabled={busy} className={danger ? 'red' : ''} onClick={click}>
      {glyph}
      {label}
    </button>
  )
  const submit = () =>
    perform(async () => {
      if (op === 'create' || op === 'folder' || op === 'template') {
        const raw = join(folder, segment(name.trim()))
        const entry = await db.create(
          vault.id,
          raw,
          op === 'folder' ? 'folder' : 'note',
          op === 'template' ? preview : (task.text ?? ''),
        )
        if (entry.kind === 'note') open(entry)
        else report('Created ' + entry.path)
      }
      if (op === 'move') await db.relocate(await Promise.all(refs.map(fresh)), folder)
      if (op === 'rename') {
        const path = join(folderOf(f.path), segment(name.trim()))
        await db.move(vault.id, new Map([[f.id, f.kind === 'note' ? notePath(path) : path]]))
      }
      if (op === 'colour')
        await db.configure(vault.id, {
          colours: { ...vault.colours, [f.id]: colour },
          icons: { ...vault.icons, [f.id]: icon },
        })
      if (op === 'trash') {
        await db.trash(await Promise.all(refs.map(fresh)))
        report('Moved to trash. Restore from the file browser.')
      }
      if (op === 'purge') await db.purge(f, name)
    })
  const choices = files
    .filter(
      (e) =>
        !e.deleted &&
        e.kind === 'folder' &&
        !(op === 'move' && refs.some((t) => inside(e.path, t.path))),
    )
    .sort((a, b) => a.path.localeCompare(b.path))
  return (
    <Modal
      title={headings[op]}
      close={() => !busy && close()}
      wide={op === 'history' || op === 'template'}
    >
      {deferred.length ? (
        <>
          <p>Save these attachments offline before making changes.</p>
          <OfflineFiles files={deferred} />
          <button className="secondary" onClick={close}>
            Close
          </button>
        </>
      ) : op === 'menu' ? (
        <div className="menu">
          {single && f.kind === 'folder' && (
            <>
              {menu('New note here', <FilePlus2 />, () => action({ op: 'create', folder: f.path }))}
              {menu('New subfolder', <FolderPlus />, () => action({ op: 'folder', folder: f.path }))}
              {menu('Folder appearance', <Palette />, () => next('colour'))}
            </>
          )}
          {single && f.kind !== 'folder' && (
            <>
              {menu(f.pinned ? 'Unpin' : 'Pin note', <Pin />, () =>
                perform(async () =>
                  db.commit(vault.id, [change(await fresh(f), { pinned: !f.pinned })], 'Pin'),
                ),
              )}
              {menu(f.favourite ? 'Remove favourite' : 'Add favourite', <Star />, () =>
                perform(async () =>
                  db.commit(
                    vault.id,
                    [change(await fresh(f), { favourite: !f.favourite })],
                    'Favourite',
                  ),
                ),
              )}
              {f.kind === 'note' &&
                menu('Open beside current note', <PanelRightOpen />, () => {
                  close()
                  c.split(f)
                })}
              {menu('Duplicate', <Copy />, () =>
                perform(async () => open(await db.duplicate(await fresh(f)))),
              )}
              {menu('Version history', <History />, () => next('history'))}
            </>
          )}
          {single && menu('Rename', <Pencil />, () => next('rename'))}
          {menu('Move', <FolderInput />, () => next('move'))}
          {menu('Archive', <Archive />, () =>
            perform(() => db.relocate(refs, 'Archive'), 'Moved to Archive'),
          )}
          {single &&
            menu(f.kind === 'folder' ? 'Export folder' : 'Download file', <Download />, () =>
              perform(async () => (f.kind === 'folder' ? backup(f.path) : saveOne(await fresh(f)))),
            )}
          {menu('Move to trash', <Trash2 />, () => next('trash'), true)}
        </div>
      ) : op === 'history' ? (
        <HistoryView
          file={f}
          restore={(s) =>
            void perform(
              async () => open(await db.restoreVersion(await fresh(f), s)),
              'Revision restored',
            )
          }
          onError={setError}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          {['create', 'folder', 'rename', 'template', 'purge'].includes(op) && (
            <label className="field">
              {op === 'purge'
                ? 'Type the full path to erase this file and all its local versions: ' + f.path
                : op === 'folder'
                  ? 'Folder name'
                  : 'Name'}
              <input
                data-focus
                required
                maxLength={op === 'purge' ? 1024 : 230}
                placeholder={op === 'folder' ? 'Folder name' : op === 'purge' ? f.path : 'Untitled'}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          {['move', 'create', 'folder', 'template'].includes(op) && (
            <label className="field">
              Location
              <select value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">{vault.name} /</option>
                {folder && !choices.some((d) => d.path === folder) && (
                  <option value={folder}>{folder} (new)</option>
                )}
                {choices.map((d) => (
                  <option key={d.id} value={d.path}>
                    {d.path}
                  </option>
                ))}
              </select>
            </label>
          )}
          {op === 'template' && (
            <>
              <label className="field">
                Template
                <select value={template} onChange={(e) => pick(e.target.value)}>
                  {Object.keys(templates).map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                  {custom.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.path}
                    </option>
                  ))}
                </select>
              </label>
              {fields.map((k) => (
                <label key={k} className="field">
                  {k}
                  <input
                    value={variables[k] ?? ''}
                    onChange={(e) => setVars({ ...variables, [k]: e.target.value })}
                  />
                </label>
              ))}
              <pre className="diff">{preview}</pre>
              <small>
                Save Markdown in Templates to add your own. Variables support title, folder, vault,
                date, time and custom text.
              </small>
            </>
          )}
          {op === 'colour' && (
            <>
              <div className="row wrap">
                {colours.map((c) => (
                  <button
                    type="button"
                    className="swatch"
                    style={{ background: c }}
                    aria-pressed={colour === c}
                    key={c}
                    aria-label={c}
                    onClick={() => paint(c)}
                  />
                ))}
              </div>
              <label className="field">
                Icon
                <select value={icon} onChange={(e) => setIcon(e.target.value)}>
                  {['', '📘', '🌱', '💼', '🎓', '🏠', '🔬', '💡', '📌'].map((c) => (
                    <option key={c} value={c}>
                      {c || 'Default folder'}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {op === 'trash' && (
            <p>
              Move{' '}
              {single
                ? f.path + (f.kind === 'folder' ? ' and its contents' : '')
                : refs.length + ' items'}{' '}
              to trash? You can restore {single ? 'it' : 'them'} later.
            </p>
          )}
          {op === 'purge' && <p className="warning">You can’t undo this. Existing backups are kept.</p>}
          {op === 'rename' && (
            <p>
              Unique links in this vault will update automatically. Check ambiguous links in Note
              details.
            </p>
          )}
          <div className="actions">
            <button type="button" className="plain" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className={op === 'purge' || op === 'trash' ? 'destructive' : 'primary'}
              disabled={busy || (op === 'purge' && name !== f.path)}
            >
              {op === 'move' ? <MoveRight /> : op === 'create' ? <ArrowRight /> : null}
              {busy
                ? 'Working…'
                : op === 'purge'
                  ? 'Delete forever'
                  : op === 'trash'
                    ? 'Move to trash'
                    : op === 'move'
                      ? 'Move here'
                      : op === 'rename'
                        ? 'Rename'
                        : op === 'colour'
                          ? 'Save'
                          : op === 'folder'
                            ? 'Create folder'
                            : 'Create note'}
            </button>
          </div>
        </form>
      )}
      <Danger message={error} />
    </Modal>
  )
}
