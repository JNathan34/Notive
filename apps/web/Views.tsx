import { HostedAccount } from './HostedAccount.tsx'
import { UpdateButton } from './NativeUpdates.tsx'
import { About } from './About.tsx'
import { BrowserStorage } from './Availability.tsx'
import { nativeShell } from '../../packages/providers/shell.ts'
import { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react'
import {
  Search,
  FileText,
  Bookmark,
  CheckSquare,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  ArchiveRestore,
  Trash2,
  Plus,
  ClipboardList,
  CalendarDays,
  FilePlus2,
  FileCode2,
  FileDown,
  FileUp,
  ArrowUpRight,
  Network,
  Star,
  BookOpen,
  Sun,
  Moon,
  Laptop,
  Check,
  FolderOpen,
  Download,
} from 'lucide-react'
import { title, folderOf, leaf } from '../../packages/security/paths.ts'
import { filterJobs, isoWeek, type Period, type Job } from '../../packages/core/planning.ts'
import type { Cloud, Entry, Hit, Preferences, Vault } from '../../packages/types/index.ts'
import type { Projection, Summary } from '../../packages/search/project.ts'
import { dateKey, templates } from '../../packages/core/templates.ts'
import { db } from '../../packages/storage/db.ts'
import { IconButton } from '../../packages/ui/controls.tsx'
import { brand, colours } from '../../packages/ui/brand.ts'
import { previewType } from '../../packages/security/preview.ts'
import { errorText, mediaType } from '../../packages/core/bytes.ts'
import { OfflineFiles } from './Offline.tsx'
import { saveOne, type Action } from './FileActions.tsx'
import type { Page } from './navigation.tsx'

// A projection can still describe the last query during the worker debounce.
// Retain an early Enter only while this field and this exact query are current.
export function SearchInput({
  query,
  set,
  result,
  open,
  command,
}: {
  query: string
  set: (value: string) => void
  result?: Projection
  open: (id: string) => void
  command?: () => void
}) {
  const pending = useRef<HTMLInputElement | null>(null)
  const submit = () => {
    if (command && !query) command()
    else if (result?.hits[0]) open(result.hits[0].id)
    else if (result && !result.error) command?.()
  }
  useEffect(() => {
    const field = pending.current
    if (!field || !result) return
    pending.current = null
    if (document.activeElement === field && field.value === query) submit()
  }, [result, query])
  return (
    <input
      autoFocus={!command}
      data-focus={command ? true : undefined}
      type={command ? 'text' : 'search'}
      aria-label={command ? 'Search or jump to' : 'Search notes'}
      value={query}
      placeholder={command ? 'Find a note or command…' : 'Search notes, tags and attachments'}
      onChange={(e) => {
        pending.current = null
        set(e.target.value)
      }}
      onBlur={() => {
        pending.current = null
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.repeat) return
        e.preventDefault()
        if (result || (command && !query)) submit()
        else pending.current = e.currentTarget
      }}
    />
  )
}

export function SearchResults({
  hits,
  open,
  error,
  query,
}: {
  hits?: Hit[]
  open: (id: string) => void
  error?: string
  query: string
}) {
  return (
    <div className="hits" aria-live="polite">
      {error ? (
        <p className="error">{error}</p>
      ) : hits?.length ? (
        hits.map((h) => (
          <button key={h.id} onClick={() => open(h.id)}>
            <FileText />
            <span>
              <b>{title(h.path)}</b>
              <small>{folderOf(h.path)}</small>
              <span>{highlight(h.snippet, h.terms)}</span>
            </span>
            <ArrowUpRight />
          </button>
        ))
      ) : (
        <p className="muted">
          {!hits
            ? 'Searching…'
            : query
              ? 'No matches. Try a shorter phrase or a different filter.'
              : 'This vault is empty.'}
        </p>
      )}
    </div>
  )
}
function highlight(text: string, terms: string[]) {
  if (!terms.length) return text
  const parts = terms.filter(Boolean).map((t) => t.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
  if (!parts.length) return text
  return text
    .split(new RegExp('(' + parts.join('|') + ')', 'ig'))
    .map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))
}
export function Find({
  vault,
  q,
  set,
  open,
  result,
  save,
}: {
  vault: Vault
  q: string
  set: (s: string) => void
  open: (id: string) => void
  result?: Projection
  save: () => void
}) {
  return (
    <section className="page narrow">
      <h1>Search</h1>
      <div className="row searchField">
        <Search />
        <SearchInput query={q} set={set} result={result} open={open} />
        <IconButton
          label="Save search"
          disabled={!q}
          aria-pressed={vault.saved.includes(q)}
          onClick={save}
        >
          <Bookmark />
        </IconButton>
      </div>
      <details className="filters">
        <summary>Search filters</summary>
        <p>
          Use quotes for phrases, AND, OR, NOT, parentheses or a trailing ~ for fuzzy matching. Combine
          filters like <code>tag:work folder:Projects after:2026-01-01</code>.
        </p>
        <div className="chips">
          {[
            'file:',
            'folder:',
            'tag:',
            'prop:status=',
            'before:',
            'attachment:',
            'is:task',
            'is:orphan',
          ].map((s) => (
            <button key={s} onClick={() => set(q + ' ' + s)}>
              {s}
            </button>
          ))}
        </div>
      </details>
      {!!vault.saved.length && (
        <div className="chips">
          <small>Saved</small>
          {vault.saved.map((s) => (
            <button key={s} onClick={() => set(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      {!q && !!vault.recent.length && (
        <div className="chips">
          <small>Recent</small>
          {vault.recent.map((s) => (
            <button key={s} onClick={() => set(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      <SearchResults hits={result?.hits} query={q} error={result?.error} open={open} />
    </section>
  )
}
export function Info({
  summary,
  byId,
  open,
  search,
  history,
  jump,
  missing,
  properties,
}: {
  summary?: Summary
  byId: Pick<Map<string, Entry>, 'get'>
  open: (id: string) => void
  search: (text: string) => void
  history: () => void
  jump: (from: number, heading: string) => void
  missing: (issue: Summary['missing'][number]) => void
  properties?: () => void
}) {
  const a = summary?.analysis
  const [limits, extend] = useState<Record<string, number>>({})
  const amount = (key: string) => limits[key] ?? 50
  const more = (key: string, total: number) =>
    total > amount(key) && (
      <button className="plain" onClick={() => extend({ ...limits, [key]: amount(key) + 50 })}>
        Show more · {total - amount(key)} left
      </button>
    )
  const group = (heading: string, ids: string[] = [], expanded = true) => (
    <details open={expanded}>
      <summary>
        {heading}
        <span>{ids.length}</span>
      </summary>
      {!ids.length && <small>None</small>}
      {ids.slice(0, amount(heading)).map((id) => {
        const f = byId.get(id)
        return f ? (
          <button className="infoItem" key={id} onClick={() => open(id)} title={f.path}>
            <FileText />
            <span className="trim">{title(f.path)}</span>
          </button>
        ) : null
      })}
      {more(heading, ids.length)}
    </details>
  )
  const links = summary?.outgoing ?? []
  return (
    <div className="details">
      <h2 className="sectionTitle">Note details</h2>
      <details open>
        <summary>Outline</summary>
        {a?.headings.slice(0, amount('Outline')).map((h) => (
          <button
            key={h.from}
            className="infoItem"
            style={{ paddingLeft: Math.min(h.level - 1, 4) * 12 + 4 }}
            onClick={() => jump(h.from, h.title)}
          >
            {h.title}
          </button>
        ))}
        {more('Outline', a?.headings.length ?? 0)}
        {!a?.headings.length && <small>Add a heading to start an outline.</small>}
      </details>
      {!!a?.tags.length && (
        <div className="chips">
          {a.tags.map((t) => (
            <button key={t} onClick={() => search('#' + t)}>
              #{t}
            </button>
          ))}
        </div>
      )}
      {group('Backlinks', summary?.incoming)}
      {group(
        'Outgoing links',
        links.filter((id) => byId.get(id)?.kind === 'note'),
      )}
      {!!summary?.missing.length && (
        <details open>
          <summary>
            Unresolved<span>{summary.missing.length}</span>
          </summary>
          {summary.missing.slice(0, amount('Unresolved')).map((r, i) => (
            <button className="infoItem" key={i} onClick={() => missing(r)}>
              {r.options.length ? <ChevronsUpDown /> : <Plus />}
              {r.target}
            </button>
          ))}
          {more('Unresolved', summary.missing.length)}
        </details>
      )}
      {group('Related notes', summary?.related, false)}
      {group('Unlinked mentions', summary?.mentions, false)}
      {group(
        'Attachments',
        links.filter((id) => byId.get(id)?.kind === 'asset'),
        false,
      )}
      <details>
        <summary>Properties</summary>
        {a?.warning && <p className="warning">{a.warning}</p>}
        {Object.entries(a?.properties ?? {}).map(([k, v]) => (
          <div key={k} className="prop">
            <b>{k}</b>
            <span>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
          </div>
        ))}
        {!Object.keys(a?.properties ?? {}).length && (
          <small>Add YAML frontmatter to the top of your note.</small>
        )}
        {properties && (
          <button className="plain" onClick={properties}>
            Edit properties
          </button>
        )}
      </details>
      <button className="plain" onClick={history}>
        Version history <ChevronRight />
      </button>
    </div>
  )
}
export function Tasks({
  tasks,
  files,
  open,
  toggle,
  add,
}: {
  tasks: Job[]
  files: Entry[]
  open: (id: string) => void
  toggle: (task: Job) => void
  add: () => void
}) {
  const [mode, set] = useState('Open')
  const [folder, pick] = useState(''),
    [q, search] = useState(''),
    [limit, more] = useState(100)
  const paths = useMemo(
    () => new Map(files.filter((f) => !f.deleted && f.kind === 'note').map((f) => [f.id, f.path])),
    [files],
  )
  const folders = useMemo(
    () =>
      files
        .filter((f) => !f.deleted && f.kind === 'folder')
        .map((f) => f.path)
        .sort(),
    [files],
  )
  const today = dateKey()
  const { shown, total, done } = useMemo(
    () => filterJobs(tasks, paths, folder, q, mode),
    [tasks, paths, folder, q, mode],
  )
  return (
    <section className="page narrow">
      <div className="pageTitle">
        <h1>Tasks</h1>
        <button className="primary" onClick={add}>
          <Plus />
          Quick capture
        </button>
      </div>
      <div className="row wrap taskFilter">
        <input
          aria-label="Filter tasks"
          placeholder="Search tasks or projects…"
          type="search"
          value={q}
          onChange={(e) => {
            search(e.target.value)
            more(100)
          }}
        />
        <select
          aria-label="Folder or project"
          value={folder}
          onChange={(e) => {
            pick(e.target.value)
            more(100)
          }}
        >
          <option value="">All folders</option>
          {folders.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <p className="muted">
        {done} of {total} tasks complete
      </p>
      <progress aria-label="Task progress" value={done} max={total || 1} />
      <div className="segments">
        {['Open', 'Upcoming', 'Completed'].map((m) => (
          <button
            key={m}
            className={mode === m ? 'selected' : ''}
            onClick={() => {
              set(m)
              more(100)
            }}
          >
            {m}
          </button>
        ))}
      </div>
      <div>
        {shown.slice(0, limit).map((task) => (
          <div key={task.id + '-' + task.from} className={'job ' + (task.done ? 'done' : '')}>
            <input
              type="checkbox"
              checked={task.done}
              aria-label={'Complete ' + task.label}
              onChange={() => toggle(task)}
            />
            <button onClick={() => open(task.id)}>
              <span>
                {task.label.replace(/@(due|priority|repeat)\([^)]+\)/g, '').trim() || 'Untitled task'}
              </span>
              <small>
                {paths.get(task.id)}
                {task.priority ? ' · ' + task.priority : ''}
                {task.repeat ? ' · ' + task.repeat : ''}
              </small>
            </button>
            {task.due && (
              <small className={!task.done && task.due < today ? 'red' : ''}>{task.due}</small>
            )}
          </div>
        ))}
        {shown.length > limit && (
          <button className="secondary" onClick={() => more(limit + 100)}>
            Show more · {shown.length - limit} remaining
          </button>
        )}
        {!shown.length && (
          <div className="empty">
            <CheckSquare />
            <h2>No {mode.toLowerCase()} tasks</h2>
            <p>Add a Markdown checkbox to any note or use Quick capture.</p>
          </div>
        )}
      </div>
      <details className="filters">
        <summary>Task syntax</summary>
        <code>- [ ] Read chapter @due({today}) @priority(high) @repeat(weekly)</code>
        <p>
          Repeat values are daily, weekly or monthly. Completing a recurring task creates the next one
          in the same note.
        </p>
      </details>
    </section>
  )
}
export function Calendar({
  tasks,
  files,
  day,
}: {
  tasks: Job[]
  files: Entry[]
  day: (key: string, period?: Period) => void
}) {
  const [month, setMonth] = useState(new Date())
  const dates = useMemo(
    () => new Set(files.filter((f) => !f.deleted && f.kind === 'note').map((f) => f.path)),
    [files],
  )
  const due = useMemo(() => {
    const map = new Map<string, Job[]>()
    for (const t of tasks)
      if (!t.done && t.due) {
        const list = map.get(t.due) ?? []
        list.push(t)
        map.set(t.due, list)
      }
    return map
  }, [tasks])
  const y = month.getFullYear(),
    m = month.getMonth(),
    start = (new Date(y, m, 1).getDay() + 6) % 7
  const weeks = Array.from({ length: 6 }, (_, i) => new Date(y, m, 1 - start + i * 7)).filter(
    (d, i) => !i || d.getMonth() === m,
  )
  return (
    <section className="page">
      <div className="pageTitle">
        <h1>Calendar</h1>
        <button className="secondary" onClick={() => day(dateKey())}>
          Today's note
        </button>
      </div>
      <div className="row">
        <IconButton label="Previous month" onClick={() => setMonth(new Date(y, m - 1, 1))}>
          <ChevronLeft />
        </IconButton>
        <h2>{month.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <IconButton label="Next month" onClick={() => setMonth(new Date(y, m + 1, 1))}>
          <ChevronRight />
        </IconButton>
      </div>
      <div className="row wrap">
        <select
          className="chooseWeek"
          aria-label="Open weekly note"
          value=""
          onChange={(e) => {
            if (e.target.value) day(e.target.value, 'week')
          }}
        >
          <option value="">Weekly note…</option>
          {weeks.map((d) => (
            <option key={isoWeek(d)} value={dateKey(d)}>
              {isoWeek(d)} · {d.toLocaleDateString()}
            </option>
          ))}
        </select>
        <button className="secondary" onClick={() => day(dateKey(month), 'month')}>
          Monthly note
        </button>
        <button className="plain" onClick={() => setMonth(new Date())}>
          Today
        </button>
      </div>
      <div className="calendar">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((s) => (
          <b key={s}>{s}</b>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const d = new Date(y, m, i - start + 1),
            key = dateKey(d),
            has = dates.has('Daily Notes/' + key + '.md'),
            jobs = due.get(key) ?? []
          return (
            <button
              key={i}
              aria-current={key === dateKey() ? 'date' : undefined}
              aria-label={[
                d.getDate(),
                jobs.length ? jobs.length + ' due' : '',
                d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
                has ? 'Open daily note' : 'Create daily note',
              ]
                .filter(Boolean)
                .join(' ')}
              className={(key === dateKey() ? 'selected ' : '') + (d.getMonth() !== m ? 'muted' : '')}
              onClick={() => day(key)}
            >
              <span>{d.getDate()}</span>
              {has && <FileText />}
              {!!jobs.length && (
                <small title={jobs.map((j) => j.label).join(', ')}>{jobs.length} due</small>
              )}
            </button>
          )
        })}
      </div>
      <small>Select a date to create or open its daily note. A page icon marks an existing note.</small>
    </section>
  )
}

export function Home({
  files,
  vault,
  action,
  open,
  day,
  go,
  quick,
}: {
  files: Entry[]
  vault: Vault
  action: (a: Action) => void
  open: (f: Entry) => void
  day: () => void
  go: (page: Page) => void
  quick: () => void
}) {
  const notes = files.filter((f) => !f.deleted && f.kind === 'note').sort((a, b) => b.edited - a.edited)
  const list = (items: Entry[]) => (
    <div className="hits">
      {items.map((f) => (
        <button key={f.id} onClick={() => open(f)}>
          <FileText />
          <span>
            <b>{title(f.path)}</b>
            <small>{folderOf(f.path) || vault.name}</small>
          </span>
          <small>{new Date(f.edited).toLocaleDateString()}</small>
        </button>
      ))}
    </div>
  )
  return (
    <section className="page narrow">
      <small className="eyebrow">
        {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
      </small>
      <h1>{vault.name}</h1>
      <div className="row wrap">
        <button className="primary" onClick={() => action({ op: 'create' })}>
          <FilePlus2 />
          New note
        </button>
        <button className="secondary" onClick={day}>
          <CalendarDays />
          Daily note
        </button>
        <button className="secondary" onClick={quick}>
          <ClipboardList />
          Quick capture
        </button>
        <button className="secondary" onClick={() => action({ op: 'template' })}>
          <FileCode2 />
          Use template
        </button>
      </div>
      {!!notes.some((f) => f.favourite || f.pinned) && (
        <>
          <h2 className="sectionTitle">
            <Star />
            Shortcuts
          </h2>
          {list(notes.filter((f) => f.favourite || f.pinned))}
        </>
      )}
      <div className="pageTitle">
        <h2 className="sectionTitle">Recently edited</h2>
        <button className="plain" onClick={() => go('graph')}>
          <Network />
          Explore graph
        </button>
      </div>
      {notes.length ? (
        list(notes.slice(0, 20))
      ) : (
        <div className="empty">
          <BookOpen />
          <h2>Make this vault yours</h2>
          <p>Start with a note or choose a template.</p>
        </div>
      )}
    </section>
  )
}
export function Trash({
  files,
  restore,
  erase,
}: {
  files: Entry[]
  restore: (file: Entry) => void
  erase: (file: Entry) => void
}) {
  const gone = files.filter((f) => f.deleted).sort((a, b) => b.deleted! - a.deleted!)
  return (
    <section className="page narrow">
      <h1>Trash</h1>
      <p className="muted">Items stay here until you explicitly delete them forever.</p>
      {!gone.length && (
        <div className="empty">
          <Trash2 />
          <h2>Trash is empty</h2>
        </div>
      )}
      {gone.map((f) => (
        <div key={f.id} className="job">
          <span className="grow trim">{f.path}</span>
          <IconButton label={'Restore ' + f.path} onClick={() => restore(f)}>
            <ArchiveRestore />
          </IconButton>
          <IconButton label={'Permanently delete ' + f.path} onClick={() => erase(f)}>
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </section>
  )
}
interface SettingsProps {
  connect: (provider: Cloud) => void
  prefs: Preferences
  set: (p: Preferences) => void
  vault: Vault
  backup: () => void
  add: () => void
  files: Entry[]
  action: (a: Action) => void
  go: (p: Page) => void
  guard: (p: Promise<unknown>) => void
  install?: () => void
}
export function SettingsView({
  connect,
  prefs: p,
  set,
  vault: v,
  backup,
  add,
  files,
  action,
  go,
  guard,
  install,
}: SettingsProps) {
  const change = (next: Partial<Preferences>) => set({ ...p, ...next })
  const custom = files.filter((f) => !f.deleted && f.kind === 'note' && f.path.startsWith('Templates/'))
  const [sample, pick] = useState('Daily planning')
  const [capacity, estimate] = useState('')
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then((s) =>
        estimate(
          Math.round((s.usage ?? 0) / 1048576) +
            ' MiB used of about ' +
            Math.round((s.quota ?? 0) / 1048576) +
            (nativeShell() ? ' MiB available to this app' : ' MiB available to this site'),
        ),
      )
      .catch(() => estimate('Device estimate unavailable.'))
  }, [])
  return (
    <section className="page narrow settings">
      <div className="pageTitle">
        <h1>Settings</h1>
        <small>{brand.name} · 0.1.0</small>
      </div>
      <h2 className="sectionTitle">Appearance</h2>
      <div className="setting">
        <span>Theme</span>
        <div className="segments">
          {(
            [
              ['auto', Laptop],
              ['light', Sun],
              ['dark', Moon],
            ] as const
          ).map(([theme, Icon]) => (
            <button
              className={p.theme === theme ? 'selected' : ''}
              key={theme}
              aria-pressed={p.theme === theme}
              onClick={() => change({ theme })}
            >
              <Icon />
              {theme === 'auto' ? 'System' : theme === 'light' ? 'Light' : 'Dark'}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <span>Accent colour</span>
        <div className="row wrap">
          {colours.map((c) => (
            <button
              aria-label={'Accent ' + c}
              key={c}
              className="swatch"
              style={{ background: c }}
              aria-pressed={c === p.accent}
              onClick={() => change({ accent: c })}
            >
              {p.accent === c && <Check />}
            </button>
          ))}
          <input
            aria-label="Custom accent"
            type="color"
            value={p.accent}
            onChange={(e) => change({ accent: e.target.value })}
          />
        </div>
      </div>
      <label className="setting">
        Editor typeface
        <select
          value={p.font}
          onChange={(e) => change({ font: e.target.value as Preferences['font'] })}
        >
          <option value="sans">Inter</option>
          <option value="serif">Newsreader</option>
          <option value="mono">Monospace</option>
          <option value="readable">Spaced sans serif</option>
        </select>
      </label>
      <label className="setting">
        Font size · {p.size}px
        <input
          type="range"
          min="13"
          max="26"
          value={p.size}
          onChange={(e) => change({ size: +e.target.value })}
        />
      </label>
      <label className="setting">
        Line spacing · {p.spacing}
        <input
          type="range"
          min="1.25"
          max="2.2"
          step=".05"
          value={p.spacing}
          onChange={(e) => change({ spacing: +e.target.value })}
        />
      </label>
      {(
        [
          ['contrast', 'High contrast'],
          ['reduceMotion', 'Reduce motion'],
          ['simple', 'Hide advanced navigation'],
        ] as const
      ).map(([key, label]) => (
        <label className="setting" key={key}>
          {label}
          <input
            type="checkbox"
            checked={p[key]}
            onChange={(e) => change({ [key]: e.target.checked })}
          />
        </label>
      ))}
      <h2 className="sectionTitle">Storage &amp; backups</h2>
      <HostedAccount connect={connect} settings />
      <p>
        {v.name} ·{' '}
        {v.connection?.provider ?? (nativeShell() ? 'Local app storage' : 'Local browser storage')}
        <br />
        <small>{capacity}</small>
      </p>
      <p className="warning">
        {nativeShell()
          ? 'Removing the app or clearing its data can delete your vaults.'
          : 'Browser storage may be cleared.'}{' '}
        Export a verified ZIP regularly and store a copy separately. Exports contain active files,
        without the local trash or revision history.
      </p>
      <div className="row wrap">
        <button className="secondary" onClick={backup}>
          <FileDown />
          Export vault
        </button>
        <button className="secondary" onClick={add}>
          <FileUp />
          Import or restore
        </button>
        <button className="secondary" onClick={() => go('sync')}>
          Sync activity
        </button>
      </div>
      {nativeShell() ? <UpdateButton /> : <BrowserStorage install={install} />}
      <h2 className="sectionTitle">Templates</h2>
      {(
        [
          ['dailyTemplate', 'Daily'],
          ['weeklyTemplate', 'Weekly'],
          ['monthlyTemplate', 'Monthly'],
        ] as const
      ).map(([key, label]) => (
        <label className="field" key={key}>
          {label} note template
          <select
            value={v[key] ?? ''}
            onChange={(e) => guard(db.configure(v.id, { [key]: e.target.value }))}
          >
            <option value="">{label} planning</option>
            {custom.map((f) => (
              <option key={f.id} value={f.id}>
                {title(f.path)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <p>
        Templates are ordinary Markdown notes in the Templates folder. Edit them like any other note.
        Double braces insert plain text values.
      </p>
      <label className="field">
        Starter template
        <select value={sample} onChange={(e) => pick(e.target.value)}>
          {Object.keys(templates).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <pre className="diff">{templates[sample]}</pre>
      <button
        className="secondary"
        onClick={() =>
          action({ op: 'create', folder: 'Templates', name: sample, text: templates[sample] })
        }
      >
        <FolderOpen />
        Save an editable copy
      </button>
      <h2 className="sectionTitle">AI access</h2>
      <p>No built-in AI service is active. External MCP access requires a separate grant.</p>
      <div className="row wrap">
        <button className="secondary" onClick={() => go('ai')}>
          AI Connections
        </button>
      </div>
      <About />
    </section>
  )
}
const Pdf = lazy(() => import('../../packages/editor/Pdf.tsx').then((m) => ({ default: m.Pdf })))
export function Attachment({ file }: { file: Entry }) {
  const [url, set] = useState(''),
    [text, preview] = useState(''),
    [error, report] = useState('')
  const [pdf, setPdf] = useState<Blob>()
  const mime = mediaType(file.path)
  useEffect(() => {
    let current = true,
      uri = ''
    if (file.blob)
      void db
        .blob(file.vault, file.blob)
        .then(async (data) => {
          if (mime === 'application/octet-stream') return
          const type = await previewType(file.path, data)
          if (!current) return
          if (!type)
            throw Error(
              'This file does not match the expected preview format. The original bytes are preserved.',
            )
          if (mime === 'text/plain') {
            const snippet = await data.slice(0, 100000).text()
            if (current) preview(snippet)
            return
          }
          if (mime === 'application/pdf') {
            setPdf(data)
            return
          }
          if (/^(image|audio|video)\//.test(mime)) {
            uri = URL.createObjectURL(data.slice(0, data.size, mime))
            set(uri)
          }
        })
        .catch((e) => report(errorText(e)))
    return () => {
      current = false
      URL.revokeObjectURL(uri)
    }
  }, [file.blob])
  if (file.deferred)
    return (
      <section className="page narrow">
        <h2>{leaf(file.path)}</h2>
        <OfflineFiles files={[file]} />
      </section>
    )
  return (
    <section className="page narrow asset">
      <h2>{leaf(file.path)}</h2>
      <small>
        {((file.size ?? 0) / 1024).toFixed(1)} KiB · {mime}
      </small>
      {url && mime.startsWith('image/') && <img src={url} alt={leaf(file.path)} />}
      {url && mime.startsWith('audio/') && <audio src={url} controls />}
      {url && mime.startsWith('video/') && <video src={url} controls />}
      {pdf && (
        <Suspense fallback={<p>Opening PDF…</p>}>
          <Pdf blob={pdf} name={leaf(file.path)} />
        </Suspense>
      )}
      {text && <pre className="diff">{text}</pre>}
      <button className="secondary" onClick={() => saveOne(file).catch((e) => report(errorText(e)))}>
        <Download />
        Download attachment
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  )
}
