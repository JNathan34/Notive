import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import {
  Check,
  Cloud,
  Download,
  FolderPlus,
  FilePlus2,
  HardDrive,
  Plus,
  Search,
  X,
  ArrowLeftRight,
  NotebookPen,
  FileCode2,
  AlertTriangle,
} from 'lucide-react'
import { Modal, IconButton, Loading } from '../../packages/ui/controls.tsx'
import { db, type VaultSnapshot } from '../../packages/storage/db.ts'
import { dateKey } from '../../packages/core/templates.ts'
import { ending, errorText } from '../../packages/core/bytes.ts'
import { fold, leaf, folderOf, title, resolveRelative } from '../../packages/security/paths.ts'
import { linkResolver, toggleTask, wikiPath } from '../../packages/core/actions.ts'
import { defaults, type Vertex } from '../../packages/graph/index.ts'
import type {
  Entry,
  GraphOptions,
  Reference,
  Vault,
  Preferences,
  Remote,
  Task,
} from '../../packages/types/index.ts'
import type { EditorHandle } from '../../packages/editor/Editor.tsx'
import { useFiles, useData, useDrafts, usePreference, useProjection, useSmall } from './hooks.ts'
import { Rail, Tree, Tabs, Resize, FileDrawer, pages, type Page } from './navigation.tsx'
import { NotePane, type Mode } from './NotePane.tsx'
import { periodNote, type Period } from '../../packages/core/planning.ts'
import { Properties } from './Properties.tsx'
import { RepairLink, type Repair } from './RepairLink.tsx'
import { FileActions, type Action } from './FileActions.tsx'
import {
  Find,
  Home,
  SettingsView,
  Tasks,
  Calendar,
  Trash,
  Info,
  SearchInput,
  SearchResults,
} from './Views.tsx'
import { TransferReview } from './Transfer.tsx'
import { fileProgress } from './file-progress.ts'
import { useSync, SyncView } from './Sync.tsx'
const AIConnections = lazy(() =>
  import('./AIConnections.tsx').then((m) => ({ default: m.AIConnections })),
)
const CanvasLibrary = lazy(() => import('./Canvas.tsx').then((m) => ({ default: m.CanvasLibrary })))
const GraphView = lazy(() => import('./GraphView.tsx').then((m) => ({ default: m.GraphView })))

export interface WorkspaceProps {
  vault: Vault
  vaults: Vault[]
  first?: string
  select: (v: Vault) => void
  add: () => void
  prefs: Preferences
  setPrefs: (p: Preferences) => void
  install?: () => void
  error: (s: string) => void
  connect: (p: Remote) => void
}
type Dialog = 'palette' | 'switcher' | 'more' | 'quick' | 'split' | 'ambiguity' | 'details' | null
export function Workspace(props: WorkspaceProps) {
  const records = useFiles(props.vault.id, props.error)
  if (!records) return <Loading />
  if (props.vault.migration)
    return <TransferReview v={props.vault} vaults={props.vaults} select={props.select} />
  return <Desk {...props} records={records} />
}
function Desk({
  vault: v,
  vaults,
  first,
  records,
  select,
  add,
  prefs,
  setPrefs,
  install,
  error,
  connect,
}: WorkspaceProps & { records: VaultSnapshot }) {
  const { files, layout, positions } = records
  const small = useSmall(),
    key = 'folio:' + v.id + ':'
  const [notice, say] = useState(''),
    [action, act] = useState<Action>(),
    [dialog, show] = useState<Dialog>(null),
    [query, search] = useState('')
  const [properties, editProperties] = useState<Entry>()
  const [repair, setRepair] = useState<Repair>()
  const [choices, choose] = useState<Entry[]>([]),
    [fragment, setFragment] = useState('')
  const [focusMode, focus] = useState(false),
    [drawer, setDrawer] = useState(false)
  const [left, toggleLeft] = usePreference(key + 'left', true),
    [right, toggleRight] = usePreference(key + 'right', window.innerWidth >= 1200)
  const [width, setWidth] = usePreference(key + 'width', 252),
    [rightWidth, setRightWidth] = usePreference(key + 'rightWidth', 255)
  const available = useMemo(() => files.filter((f) => !f.deleted && f.kind !== 'folder'), [files])
  const firstFile = available.find((f) => f.path === first) ?? available.find((f) => f.kind === 'note')
  const [active, activate] = usePreference(key + 'active', firstFile?.id ?? '')
  const [tabs, tab] = usePreference<string[]>(key + 'tabs', firstFile ? [firstFile.id] : [])
  const [page, setPage] = useState<Page>(active ? 'files' : 'home')
  useEffect(() => {
    if (
      v.connection?.origin === location.origin &&
      new URLSearchParams(location.search).has('identityLinked')
    ) {
      history.replaceState({}, '', location.pathname)
      setPage('sync')
      say('Single sign-on linked. Your local password still works.')
    }
    if (
      v.connection?.provider === 'server' &&
      v.connection.origin === location.origin &&
      new URLSearchParams(location.search).has('backupLinked')
    ) {
      history.replaceState({}, '', location.pathname)
      setPage('sync')
      say('Storage connected. Choose which backups to copy.')
    }
  }, [])
  const [mode, setMode] = usePreference<Mode>(
    key + 'mode',
    first?.endsWith('Getting started.md') ? 'read' : 'live',
  )
  const [second, setSecond] = useState(''),
    [secondMode, setSecondMode] = useState<Mode>('read')
  const [graph, setGraph] = useState<GraphOptions>(v.graph ?? defaults)
  const [capture, write] = useState(''),
    [asTask, isTask] = useState(true)
  const [due, schedule] = useState(''),
    [priority, rank] = useState(''),
    [repeat, recur] = useState('')
  const [backing, setBacking] = useState<{ label: string; cancel?: () => void }>()
  const exporting = useRef(false)
  const editor = useRef<EditorHandle | null>(null),
    sideEditor = useRef<EditorHandle | null>(null)
  const drafts = useDrafts(records, say)
  const byId = useMemo(() => {
    const get = (key: string) => {
      const entry = files[positions.get(key) ?? -1]
      return entry && !entry.deleted && entry.kind !== 'folder' ? entry : undefined
    }
    return { get, has: (key: string) => !!get(key) }
  }, [files, positions])
  const file = byId.get(active),
    side = second !== active ? byId.get(second) : undefined
  const showing = page === 'files' && file
  const busy = drafts.busy,
    failed = drafts.failed
  const resolve = useMemo(() => linkResolver(available), [available])
  const layoutOptions = useMemo(
    () => ({ ...graph }),
    [
      graph.mode,
      graph.value,
      graph.depth,
      graph.isolate,
      graph.colour,
      graph.category,
      graph.minimum,
      graph.relation,
      graph.attachments,
    ],
  )
  const data = useProjection(
    records,
    active,
    page === 'search' || dialog === 'palette' ? query : undefined,
    page === 'graph' ? layoutOptions : undefined,
    page === 'tasks' || page === 'calendar',
    right || dialog === 'details',
    error,
  )
  const searchResult = data?.query === query ? data : undefined
  const summary = data?.summary.id === active ? data.summary : undefined
  const pending = useData(() => db.dirty.where('vault').equals(v.id).count(), [v.id], error)
  const sync = useSync(v, pending ?? 0, error)
  const { status } = sync
  const guard = useCallback(
    (p: Promise<unknown>) => {
      void p.catch((e) => error(errorText(e)))
    },
    [error],
  )
  const safe = (run: () => unknown) => guard(drafts.flush().then(run))
  const close = () => {
    act(undefined)
    show(null)
  }
  const start = (a: Action) => {
    show(null)
    setDrawer(false)
    act(a)
  }
  const open = useCallback(
    (entry: Entry, anchor = '') => {
      if (entry.deleted || entry.vault !== v.id) return
      if (entry.kind === 'folder') {
        toggleLeft(true)
        setDrawer(true)
        return
      }
      activate(entry.id)
      tab((list) => (list.includes(entry.id) ? list : [...list, entry.id]))
      setPage('files')
      setFragment(anchor)
      if (anchor) setMode('read')
      setDrawer(false)
      show(null)
      act(undefined)
    },
    [v.id],
  )
  useEffect(() => {
    const target = new URLSearchParams(location.search)
    if (
      !v.connection ||
      v.connection.provider !== 'server' ||
      v.connection.origin !== location.origin ||
      target.get('vault') !== v.connection.root ||
      !target.get('note')
    )
      return
    let done = false
    guard(
      db.bases
        .where('vault')
        .equals(v.id)
        .toArray()
        .then((rows) => {
          if (done) return
          const match = rows.find((row) => row.remote.id === target.get('note'))
          const entry = match && byId.get(match.id)
          if (entry) {
            open(entry)
            history.replaceState({}, '', location.pathname)
          } else if (status?.state === 'idle' && status.last)
            say('The linked note has not been found. Check sync and the selected vault.')
        }),
    )
    return () => {
      done = true
    }
  }, [byId, v.id, status?.last, open])
  const byKey = (id: string) => {
    const f = byId.get(id)
    if (f) open(f)
  }
  const visit = (id: string) => {
    if (query.trim())
      guard(db.configure(v.id, { recent: [query, ...v.recent.filter((s) => s !== query)].slice(0, 8) }))
    byKey(id)
  }
  const follow = useCallback(
    (source: Entry, r: Reference) => {
      const matches = resolve(source, r)
      if (matches.length === 1) {
        open(matches[0], r.fragment)
        return
      }
      if (matches.length) {
        choose(matches)
        show('ambiguity')
        return
      }
      const path = r.wiki ? wikiPath(r.target) : resolveRelative(source.path, r.target)
      if (!path || (r.embed && !/\.md$/i.test(path) && /\.\w+$/.test(path))) {
        error('This attachment is missing. Import it into the vault to enable previews.')
        return
      }
      start({ op: 'create', folder: folderOf(path), name: title(path) })
    },
    [resolve, open, error],
  )
  const go = (p: Page) => {
    setDrawer(false)
    show(null)
    act(undefined)
    focus(false)
    if (p === 'files') {
      if (small) {
        setDrawer(true)
        return
      }
      toggleLeft(true)
    }
    if (p === 'search') search('')
    setPage(p)
  }
  const palette = () => {
    setDrawer(false)
    search('')
    show('palette')
  }
  const backup = async (folder = '') => {
    if (exporting.current) throw Error('An export is already running.')
    exporting.current = true
    const ctl = new AbortController()
    const status = (label: string) => setBacking({ label, cancel: () => ctl.abort() })
    try {
      status('Preparing ZIP…')
      await drafts.flush()
      ctl.signal.throwIfAborted()
      const { exportZip, download } = await import('../../packages/storage/archive.ts')
      const blob = await exportZip(db, v.id, folder, {
        signal: ctl.signal,
        progress: fileProgress((n, total) => status('Packing ZIP · ' + n + ' / ' + total)),
        verifyProgress: fileProgress((n, total) => status('Verifying ZIP · ' + n + ' / ' + total)),
      })
      ctl.signal.throwIfAborted()
      setBacking({ label: 'Saving ZIP…' })
      await download(blob, (leaf(folder) || v.name) + ' ' + dateKey() + '.zip')
      say('ZIP verified. Keep the download somewhere safe.')
    } catch (e) {
      if (!ctl.signal.aborted) throw e
      else say('Export cancelled.')
    } finally {
      setBacking(undefined)
      exporting.current = false
    }
  }
  const daily = (key?: string, period: Period = 'day') =>
    safe(async () => {
      const { path, text } = periodNote(v, files, period, key)
      const found = await db.find(v.id, path)
      open(found ?? (await db.create(v.id, path, 'note', text)))
      setMode('live')
    })
  const quick = () => {
    write('')
    schedule('')
    rank('')
    recur('')
    show('quick')
  }
  const captureNote = () =>
    safe(async () => {
      const path = 'Inbox.md',
        found = await db.find(v.id, path)
      const metadata = asTask
        ? (due ? ' @due(' + due + ')' : '') +
          (priority ? ' @priority(' + priority + ')' : '') +
          (repeat ? ' @repeat(' + repeat + ')' : '')
        : ''
      const nl = ending(found?.text ?? '')
      const [start, ...lines] = capture.trim().split(/\r?\n/)
      const item =
        (asTask ? '- [ ] ' : '- ') + [start + metadata, ...lines.map((l) => '  ' + l)].join(nl) + nl
      if (found) await db.edit(found, found.text + (found.text.endsWith(nl) ? '' : nl) + item)
      else await db.create(v.id, path, 'note', '# Inbox\n\n' + item)
      say('Saved to Inbox')
      close()
    })
  const toggle = (t: Task & { id: string }) => {
    const f = byId.get(t.id)
    if (f)
      try {
        drafts.edit(f, toggleTask(drafts.map.get(f.id)?.value ?? f.text, t))
      } catch (e) {
        error(errorText(e))
      }
  }
  const clickVertex = (n: Vertex) => {
    if (n.missing && n.from) {
      const f = byId.get(n.from)
      if (f) follow(f, { target: n.path, from: 0, to: 0, fragment: '', wiki: true, embed: false })
    } else byKey(n.id)
  }
  const commands = [
    { name: 'New note', Icon: FilePlus2, run: () => start({ op: 'create' }) },
    { name: 'New folder', Icon: FolderPlus, run: () => start({ op: 'folder' }) },
    { name: 'New from template', Icon: FileCode2, run: () => start({ op: 'template' }) },
    { name: 'Daily note', Icon: NotebookPen, run: () => daily() },
    { name: 'Weekly note', Icon: NotebookPen, run: () => daily(undefined, 'week') },
    { name: 'Monthly note', Icon: NotebookPen, run: () => daily(undefined, 'month') },
    { name: 'Quick capture', Icon: Plus, run: quick },
    {
      name: 'Export vault',
      Icon: Download,
      run: () => {
        show(null)
        guard(backup())
      },
    },
    ...Object.entries(pages).map(([id, [name, Icon]]) => ({ name, Icon, run: () => go(id as Page) })),
  ].filter((c) => !query || fold(c.name).includes(fold(query)))
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => say(''), 5200)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape' && !dialog && !action) {
        setDrawer(false)
        focus(false)
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      if (dialog || action) return
      const k = e.key.toLowerCase()
      if (
        ['k', 'p', 's', 'o'].includes(k) ||
        (e.shiftKey && ['f', 'n'].includes(k)) ||
        e.key === 'Enter'
      ) {
        e.preventDefault()
        if (k === 's') safe(() => say('All edits saved on this device.'))
        else if (k === 'n') start({ op: 'create' })
        else if (k === 'f') go('search')
        else if (e.key === 'Enter') setMode((m) => (m === 'read' ? 'live' : 'read'))
        else palette()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })
  useEffect(() => {
    if (file || !active) return
    let cancelled = false
    guard(
      db.files.get(active).then((entry) => {
        if (cancelled || (entry && entry.vault === v.id && !entry.deleted)) return
        activate('')
        if (page === 'files') setPage('home')
      }),
    )
    return () => {
      cancelled = true
    }
  }, [file, active, page, v.id])
  const remove = (f: Entry) => {
    const rest = tabs.filter((k) => k !== f.id && byId.has(k))
    tab(rest)
    if (f.id === active) {
      activate(rest.at(-1) ?? '')
      if (!rest.length) go('home')
    }
  }
  const switchVault = (vault: Vault) =>
    safe(() => {
      close()
      select(vault)
    })
  const switcher = () => {
    setDrawer(false)
    show('switcher')
  }
  const split = (f: Entry) => {
    if (f.id === active) {
      show('split')
      return
    }
    setSecond(f.id)
    setPage('files')
    toggleRight(false)
  }
  const openMenu = (entries: Entry[]) => start({ op: 'menu', files: entries })
  const tags = data?.tags ?? []
  const info = file ? (
    <Info
      key={file.id}
      byId={byId}
      properties={
        file.kind === 'note'
          ? () =>
              safe(async () => {
                const current = await db.files.get(file.id)
                if (!current || current.deleted)
                  throw Error('Open an available note to edit properties.')
                show(null)
                editProperties(current)
              })
          : undefined
      }
      summary={summary}
      open={byKey}
      search={(s) => {
        go('search')
        search(s)
      }}
      history={() => start({ op: 'history', files: [file] })}
      jump={(n, h) => {
        show(null)
        if (mode === 'read') setFragment(h)
        else editor.current?.jump(n)
      }}
      missing={(issue) => {
        if (summary?.revision !== file.rev || drafts.busy) {
          error('The note is still updating. Open note details again in a moment.')
          return
        }
        show(null)
        setRepair({ source: file, issue })
      }}
    />
  ) : null
  const common = {
    files,
    drafts,
    open,
    action: start,
    tags,
    focusMode,
    toggleFocus: () => focus(!focusMode),
    resolve,
    follow,
    error,
  }
  const filePanel = (
    <Tree
      vault={v}
      files={files}
      layout={layout}
      positions={positions}
      focus={active}
      select={open}
      more={openMenu}
      add={(folder, path) => start({ op: folder ? 'folder' : 'create', folder: path })}
      switcher={switcher}
      go={go}
      close={small ? () => setDrawer(false) : undefined}
      search={palette}
      move={(f, folder) => safe(() => db.relocate([f], folder))}
    />
  )
  const syncLabel = failed
    ? 'Save failed'
    : busy
      ? 'Saving locally…'
      : !v.connection
        ? 'Saved locally'
        : !sync.online
          ? 'Offline'
          : status?.state === 'idle' && !pending
            ? 'Up to date'
            : status?.problem || status?.state || 'Pending changes'
  const nav = (
    <Rail
      page={page}
      go={go}
      simple={prefs.simple}
      small={small}
      more={small ? () => show('more') : switcher}
      add={() => start({ op: 'create' })}
    />
  )
  return (
    <div
      data-native-pending={busy || failed || backing ? 'true' : undefined}
      className={
        'desk ' +
        (focusMode ? 'focus ' : '') +
        (side ? 'split ' : '') +
        (page === 'files' && file?.kind === 'note' && mode !== 'read' ? 'editing' : '')
      }
    >
      {!focusMode && !small && nav}
      {!focusMode && !small && left && (
        <aside className="leftSide" aria-label="File browser" style={{ width }}>
          {filePanel}
          <Resize width={width} set={setWidth} />
        </aside>
      )}
      {small && drawer && <FileDrawer close={() => setDrawer(false)}>{filePanel}</FileDrawer>}
      <div className="workspace">
        {!focusMode && (
          <Tabs
            tabs={tabs.map((k) => byId.get(k)).filter((e): e is Entry => !!e)}
            active={active}
            choose={open}
            remove={remove}
            panel={() => (small ? setDrawer(true) : toggleLeft(!left))}
            info={() => {
              if (small || window.innerWidth < 1100) show('details')
              else toggleRight(!right)
            }}
            page={page}
            small={small}
            saveState={syncLabel}
            extras={
              <>
                {!small && (
                  <IconButton label="Create note" onClick={() => start({ op: 'create' })}>
                    <Plus />
                  </IconButton>
                )}
                <IconButton label="Commands" onClick={palette}>
                  <Search />
                </IconButton>
              </>
            }
          />
        )}
        {failed && (
          <div role="alert" className="error row">
            <AlertTriangle />
            <span className="grow">{failed[1].failed}</span>
            <button className="plain" onClick={() => drafts.retry()}>
              Retry
            </button>
            <button
              className="plain"
              onClick={() =>
                guard(
                  import('../../packages/storage/archive.ts').then((m) =>
                    m.download(new Blob([failed[1].value]), leaf(failed[1].base.path)),
                  ),
                )
              }
            >
              Save a copy
            </button>
          </div>
        )}
        <main className="main">
          {showing ? (
            <div className="panes">
              <h1 className="sr-only">{title(file.path)}</h1>
              <NotePane
                key={file.id}
                file={file}
                editor={editor}
                mode={mode}
                switchMode={setMode}
                fragment={fragment}
                openSplit={!small && !side && available.length > 1 ? () => show('split') : undefined}
                {...common}
              />
              {!small && side && (
                <NotePane
                  key={side.id}
                  file={side}
                  editor={sideEditor}
                  mode={secondMode}
                  switchMode={setSecondMode}
                  closeSplit={() => setSecond('')}
                  {...common}
                />
              )}
            </div>
          ) : null}
          {(page === 'home' || (page === 'files' && !file)) && (
            <Home
              files={files}
              vault={v}
              action={start}
              open={open}
              day={daily}
              go={go}
              quick={quick}
            />
          )}
          {page === 'search' && (
            <Find
              vault={v}
              result={searchResult}
              q={query}
              set={search}
              open={visit}
              save={() =>
                guard(
                  db.configure(v.id, {
                    saved: v.saved.includes(query)
                      ? v.saved.filter((s) => s !== query)
                      : [query, ...v.saved],
                  }),
                )
              }
            />
          )}
          {page === 'canvas' && (
            <Suspense fallback={<Loading label="Opening canvases…" />}>
              <CanvasLibrary vault={v.id} files={files} open={open} />
            </Suspense>
          )}
          {page === 'graph' && (
            <Suspense fallback={<Loading label="Opening graph…" />}>
              <GraphView
                data={data?.graph}
                files={files}
                focus={active}
                options={graph}
                set={setGraph}
                tags={tags}
                vault={v}
                choose={clickVertex}
                save={() =>
                  safe(async () => {
                    await db.configure(v.id, { graph })
                    say('Graph settings saved.')
                  })
                }
              />
            </Suspense>
          )}
          {page === 'tasks' && (
            <Tasks files={files} tasks={data?.tasks ?? []} open={byKey} toggle={toggle} add={quick} />
          )}
          {page === 'calendar' && <Calendar files={files} tasks={data?.tasks ?? []} day={daily} />}
          {page === 'trash' && (
            <Trash
              files={files}
              restore={(f) =>
                safe(async () => {
                  await db.trash([f], true)
                  say('Restored ' + f.path)
                })
              }
              erase={(f) => start({ op: 'purge', files: [f] })}
            />
          )}
          {page === 'settings' && (
            <SettingsView
              prefs={prefs}
              set={setPrefs}
              vault={v}
              files={files}
              backup={() => guard(backup())}
              add={() => safe(add)}
              action={start}
              go={go}
              guard={guard}
              install={install}
            />
          )}
          {page === 'ai' && (
            <Suspense fallback={<Loading />}>
              <AIConnections vault={v} backup={() => guard(backup())} />
            </Suspense>
          )}
          {page === 'sync' && (
            <SyncView
              v={v}
              files={files}
              vaults={vaults}
              flush={() => drafts.flush()}
              select={select}
              state={sync}
              backup={() => guard(backup())}
              connect={connect}
              error={error}
              pending={pending ?? 0}
            />
          )}
        </main>
        {!focusMode && (
          <footer className="status">
            <button onClick={() => go('sync')}>
              {v.connection ? <Cloud /> : <HardDrive />}
              <span className="trim">{syncLabel}</span>
            </button>
            <span className="grow" />
            {file?.kind === 'note' && page === 'files' && (
              <>
                <span>{file.text.match(/\S+/g)?.length ?? 0} words</span>
                <span>{file.text.length} characters</span>
                <button onClick={() => show('details')}>
                  {summary?.incoming.length ?? 0}{' '}
                  {summary?.incoming.length === 1 ? 'backlink' : 'backlinks'}
                </button>
              </>
            )}
            <button onClick={() => guard(backup())}>
              <Download />
              Export vault
            </button>
          </footer>
        )}
      </div>
      {!small && right && showing && !focusMode && !side && file.kind === 'note' && (
        <aside aria-label="Note details" className="rightSide" style={{ width: rightWidth }}>
          <Resize reverse width={rightWidth} set={setRightWidth} />
          {info}
        </aside>
      )}
      {small && !focusMode && nav}
      {action && (
        <FileActions
          key={action.op}
          task={action}
          commands={{
            vault: v,
            files,
            open: (e) => {
              open(e)
              if (['create', 'template'].includes(action.op)) {
                setMode('live')
                setTimeout(() => editor.current?.focus(), 120)
              }
            },
            close,
            action: start,
            split,
            report: say,
            backup,
            drafts,
          }}
        />
      )}

      {dialog === 'palette' && (
        <Modal title="Search & commands" close={close} wide>
          <SearchInput
            query={query}
            set={search}
            result={searchResult}
            open={visit}
            command={() => commands[0]?.run()}
          />
          {!!commands.length && (
            <div className="menu">
              {commands.slice(0, query ? 6 : 5).map(({ name, Icon, run }) => (
                <button key={name} onClick={run}>
                  <Icon />
                  {name}
                </button>
              ))}
            </div>
          )}
          <SearchResults
            hits={searchResult?.hits.slice(0, 10)}
            query={query}
            open={visit}
            error={searchResult?.error}
          />
        </Modal>
      )}
      {properties && (
        <Properties
          file={properties}
          close={() => editProperties(undefined)}
          done={() => {
            editProperties(undefined)
            say('Properties saved in Markdown.')
          }}
        />
      )}
      {repair && (
        <RepairLink
          value={repair}
          files={available}
          close={() => setRepair(undefined)}
          done={() => {
            setRepair(undefined)
            say('Link updated. The original is in version history.')
          }}
          create={() => {
            setRepair(undefined)
            follow(repair.source, repair.issue.ref)
          }}
        />
      )}
      {dialog === 'details' && (
        <Modal title="Connections" close={close}>
          {info ?? <p>Open a note to see connections.</p>}
        </Modal>
      )}
      {dialog === 'switcher' && (
        <Modal title="Vaults" close={close}>
          <div className="menu">
            {vaults.map((item) => (
              <button key={item.id} onClick={() => switchVault(item)}>
                <HardDrive />
                {item.name}
                {item.id === v.id && <Check />}
              </button>
            ))}
          </div>
          <button className="secondary" onClick={() => safe(add)}>
            <Plus />
            Add or import a vault
          </button>
          <button
            className="secondary"
            onClick={() => {
              guard(backup())
              close()
            }}
          >
            <Download />
            Export vault
          </button>
        </Modal>
      )}
      {dialog === 'more' && (
        <Modal title={v.name} close={close}>
          <div className="menu">
            <button onClick={switcher}>
              <ArrowLeftRight />
              Switch vault
            </button>
            <button onClick={() => start({ op: 'folder' })}>
              <FolderPlus />
              New folder
            </button>
            <button onClick={quick}>
              <Plus />
              Quick capture
            </button>
            {Object.entries(pages)
              .filter(
                ([id]) =>
                  !['graph', 'files', 'search', ...(prefs.simple ? ['canvas', 'ai'] : [])].includes(id),
              )
              .map(([id, [label, Icon]]) => (
                <button key={id} onClick={() => go(id as Page)}>
                  <Icon />
                  {label}
                </button>
              ))}
            <button
              onClick={() => {
                close()
                guard(backup())
              }}
            >
              <Download />
              Export vault
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'quick' && (
        <Modal title="Quick capture" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              captureNote()
            }}
          >
            <textarea
              data-focus
              rows={4}
              value={capture}
              onChange={(e) => write(e.target.value)}
              placeholder="Add something to your inbox…"
              required
            />
            <label className="check">
              <input type="checkbox" checked={asTask} onChange={(e) => isTask(e.target.checked)} />
              Add as a task
            </label>
            {asTask && (
              <div className="row wrap">
                <label className="field">
                  Due date
                  <input
                    type="date"
                    value={due}
                    required={!!repeat}
                    onChange={(e) => schedule(e.target.value)}
                  />
                </label>
                <label className="field">
                  Priority
                  <select value={priority} onChange={(e) => rank(e.target.value)}>
                    <option value="">None</option>
                    {['high', 'medium', 'low'].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Repeat
                  <select value={repeat} onChange={(e) => recur(e.target.value)}>
                    <option value="">Never</option>
                    {['daily', 'weekly', 'monthly'].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <button className="primary" disabled={!capture.trim() || (asTask && !!repeat && !due)}>
              Save to Inbox
            </button>
          </form>
        </Modal>
      )}
      {(dialog === 'split' || dialog === 'ambiguity') && (
        <Modal
          title={dialog === 'split' ? 'Open side by side' : 'Which note did you mean?'}
          close={close}
        >
          <div className="menu">
            {(dialog === 'split'
              ? available.filter((f) => f.kind === 'note' && f.id !== active)
              : choices
            ).map((f) => (
              <button
                key={f.id}
                onClick={() => {
                  if (dialog === 'split') split(f)
                  else open(f)
                  close()
                }}
              >
                {f.path}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {v.connection && page !== 'sync' && status?.problem && (
        <button className="toast critical" onClick={() => go('sync')}>
          <AlertTriangle />
          {status.problem} · Review sync
        </button>
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
          <IconButton label="Dismiss" onClick={() => say('')}>
            <X />
          </IconButton>
        </div>
      )}
      {backing && (
        <div className="toast" role="status">
          {backing.label}
          {backing.cancel && <button onClick={backing.cancel}>Cancel</button>}
        </div>
      )}
    </div>
  )
}
