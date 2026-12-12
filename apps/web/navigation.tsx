import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Home,
  Files,
  Search,
  Network,
  CalendarDays,
  ListChecks,
  Settings,
  Waypoints,
  PanelLeft,
  Plus,
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FileText,
  Paperclip,
  Star,
  Pin,
  ChevronsUpDown,
  Ellipsis,
  FolderPlus,
  FilePlus2,
  Trash2,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  CheckSquare,
  PanelRight,
  Cloud,
  Clock3,
  X,
  LayoutDashboard,
} from 'lucide-react'
import type { Entry, Vault } from '../../packages/types/index.ts'
import { IconButton, Mark } from '../../packages/ui/controls.tsx'
import { folderOf, leaf, title } from '../../packages/security/paths.ts'

export const pages = {
  home: ['Home', Home],
  files: ['Files', Files],
  search: ['Search', Search],
  graph: ['Graph', Network],
  canvas: ['Canvas', LayoutDashboard],
  tasks: ['Tasks', ListChecks],
  calendar: ['Calendar', CalendarDays],
  ai: ['AI Connections', Waypoints],
  sync: ['Sync activity', Cloud],
  settings: ['Settings', Settings],
  trash: ['Trash', Trash2],
} as const
export type Page = keyof typeof pages
export function Rail({
  page,
  go,
  add,
  simple,
  small,
  more,
}: {
  page: Page
  go: (p: Page) => void
  add: () => void
  simple: boolean
  small: boolean
  more: () => void
}) {
  const render = (key: Page) => {
    const [label, Icon] = pages[key]
    return (
      <button
        key={key}
        aria-label={label}
        title={label}
        onClick={() => go(key)}
        aria-current={page === key ? 'page' : undefined}
      >
        <Icon />
        {small && <span>{label}</span>}
      </button>
    )
  }
  if (small)
    return (
      <nav className="mobileNav" aria-label="Workspace">
        {render('files')}
        {render('search')}
        <IconButton label="New note" onClick={add}>
          <Plus />
        </IconButton>
        {render('graph')}
        <button onClick={more}>
          <Ellipsis />
          <span>More</span>
        </button>
      </nav>
    )
  return (
    <nav className="rail" aria-label="Workspace">
      <button title="Vaults" aria-label="Vaults" onClick={more}>
        <Mark />
      </button>
      {render('home')}
      {render('files')}
      {render('search')}
      {render('graph')}
      {!simple && render('canvas')}
      <hr />
      {render('tasks')}
      {render('calendar')}
      <span className="grow" />
      {!simple && render('ai')}
      {render('sync')}
      {render('settings')}
    </nav>
  )
}
export function Resize({
  width,
  set,
  reverse = false,
}: {
  width: number
  set: (n: number) => void
  reverse?: boolean
}) {
  const drag = useRef({ x: 0, w: width })
  const resize = (n: number) => set(Math.max(195, Math.min(480, n)))
  return (
    <div
      role="separator"
      aria-label={reverse ? 'Resize details' : 'Resize files'}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={195}
      aria-valuemax={480}
      tabIndex={0}
      className="resize"
      onKeyDown={(e) => {
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          resize(width + (e.key === 'ArrowRight' ? 10 : -10) * (reverse ? -1 : 1))
          e.preventDefault()
        }
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, w: width }
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          resize(drag.current.w + (e.clientX - drag.current.x) * (reverse ? -1 : 1))
      }}
    />
  )
}

interface TreeProps {
  vault: Vault
  files: Entry[]
  layout: number
  positions: Map<string, number>
  focus: string
  select: (f: Entry) => void
  more: (entries: Entry[]) => void
  add: (folder: boolean, path: string) => void
  switcher: () => void
  go: (page: Page) => void
  close?: () => void
  search: () => void
  move: (f: Entry, folder: string) => void
}
export function Tree({
  vault,
  files,
  layout,
  positions,
  focus,
  select,
  more,
  add,
  switcher,
  go,
  close,
  search,
  move,
}: TreeProps) {
  const [closed, collapse] = useState<Set<string>>(new Set())
  const [recent, sort] = useState(false),
    [multi, choose] = useState(false),
    [picked, pick] = useState<string[]>([])
  const [selectedFolder, setFolder] = useState(''),
    [scroll, setScroll] = useState(0)
  const [pinned, showPins] = useState(true)
  const rowHeight = close || matchMedia('(pointer: coarse)').matches ? 50 : 32
  const { rows, starred, count } = useMemo(() => {
    const byParent = new Map<string, Entry[]>(),
      starred: Entry[] = [],
      rows: { f: Entry; depth: number }[] = []
    let count = 0
    for (const f of files) {
      if (f.deleted) continue
      if (f.kind === 'note') count++
      const key = folderOf(f.path),
        a = byParent.get(key) ?? []
      a.push(f)
      byParent.set(key, a)
      if (f.favourite || f.pinned) starred.push(f)
    }
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    const build = (path: string, depth: number) => {
      const children = byParent.get(path) ?? []
      children.sort(
        (a, b) =>
          Number(b.kind === 'folder') - Number(a.kind === 'folder') ||
          (recent ? b.edited - a.edited : collator.compare(a.path, b.path)),
      )
      for (const f of children) {
        rows.push({ f, depth })
        if (f.kind === 'folder' && !closed.has(f.id)) build(f.path, depth + 1)
      }
    }
    build('', 0)
    return { rows, starred, count }
  }, [layout, positions, closed, recent, recent ? files : undefined])
  const latest = (f: Entry) => files[positions.get(f.id)!]
  const list = useRef<HTMLDivElement>(null)
  const target = files.find((f) => f.id === focus && !f.deleted)?.path
  useLayoutEffect(() => {
    const el = list.current
    if (!el || !target) return
    const i = rows.findIndex((r) => r.f.id === focus)
    if (i < 0) {
      const next = new Set(closed)
      for (const f of files)
        if (f.kind === 'folder' && target.startsWith(f.path + '/')) next.delete(f.id)
      if (next.size !== closed.size) collapse(next)
      return
    }
    if (i * rowHeight < el.scrollTop || (i + 1) * rowHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, (i - Math.floor((el.clientHeight * 0.4) / rowHeight)) * rowHeight)
      setScroll(el.scrollTop)
    }
  }, [focus, target, recent, rowHeight])
  const start = Math.max(0, Math.min(rows.length - 1, Math.floor(scroll / rowHeight)) - 6),
    end = start + Math.ceil(window.innerHeight / rowHeight) + 14
  function toggle(set: Set<string>, id: string) {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    collapse(next)
  }
  const folder = files.some((f) => !f.deleted && f.kind === 'folder' && f.path === selectedFolder)
    ? selectedFolder
    : ''
  return (
    <div className="tree stack">
      <div className="vaultHead">
        <button onClick={switcher} aria-label={vault.name + ' · Switch vault'} title="Switch vault">
          <span
            className="vaultBadge"
            aria-hidden="true"
            data-initial={Array.from(vault.name)[0].toUpperCase()}
          />
          <span className="trim">{vault.name}</span>
          <ChevronsUpDown />
        </button>
        {close && (
          <IconButton label="Close files" onClick={close}>
            <X />
          </IconButton>
        )}
      </div>
      <button className="treeSearch" onClick={search}>
        <Search />
        Search or jump to…<kbd>Ctrl K</kbd>
      </button>
      {!!starred.length && (
        <div className="starred">
          <button className="sectionHeading" onClick={() => showPins(!pinned)}>
            {pinned ? <ChevronDown /> : <ChevronRight />}Shortcuts
          </button>
          {pinned &&
            starred.map(latest).map((f) => (
              <button
                key={f.id}
                className={'leaf ' + (f.id === focus ? 'selected' : '')}
                onClick={() => select(f)}
              >
                {f.pinned ? <Pin /> : <Star />}
                <span className="trim">{title(f.path)}</span>
              </button>
            ))}
        </div>
      )}
      <div className="treeActions">
        <button className="sectionHeading grow" onClick={() => setFolder('')} title="Select vault root">
          Files
        </button>
        <IconButton label="New note" onClick={() => add(false, folder)}>
          <FilePlus2 />
        </IconButton>
        <IconButton label="New folder" onClick={() => add(true, folder)}>
          <FolderPlus />
        </IconButton>
        <IconButton
          label={recent ? 'Sort by name' : 'Sort by recent edits'}
          onClick={() => sort(!recent)}
        >
          {recent ? <ArrowDownWideNarrow /> : <ArrowDownAZ />}
        </IconButton>
        <IconButton
          label="Select files"
          aria-pressed={multi}
          onClick={() => {
            choose(!multi)
            pick([])
          }}
        >
          <CheckSquare />
        </IconButton>
      </div>
      {multi && (
        <button
          className="secondary"
          disabled={!picked.length}
          onClick={() => {
            more(files.filter((f) => picked.includes(f.id)))
            choose(false)
            pick([])
          }}
        >
          Manage {picked.length} selected
        </button>
      )}
      <div className="treeScroll" ref={list} onScroll={(e) => setScroll(e.currentTarget.scrollTop)}>
        {!rows.length && (
          <button className="emptyTree" onClick={() => add(false, '')}>
            <Plus />
            Create your first note
          </button>
        )}
        <div style={{ height: rowHeight * rows.length, position: 'relative' }}>
          {rows.slice(start, end).map(({ f: row, depth }, i) => {
            const f = latest(row)
            const isDir = f.kind === 'folder',
              expanded = !closed.has(f.id),
              active = f.id === focus && !isDir
            const Icon = isDir
              ? expanded
                ? FolderOpen
                : Folder
              : f.kind === 'note'
                ? FileText
                : f.kind === 'canvas'
                  ? LayoutDashboard
                  : Paperclip
            return (
              <div
                key={f.id}
                className={
                  'fileRow ' + (active ? 'active ' : isDir && folder === f.path ? 'chosen ' : '')
                }
                style={{
                  top: (i + start) * rowHeight,
                  height: rowHeight - 2,
                  paddingLeft: Math.min(depth * 14, 78),
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  more([f])
                }}
                draggable={!multi}
                onDragStart={(e) => e.dataTransfer.setData('application/x-folio', f.id)}
                onDragOver={(e) => {
                  if (isDir) e.preventDefault()
                }}
                onDrop={(e) => {
                  if (!isDir) return
                  e.preventDefault()
                  const from = files.find(
                    (item) => item.id === e.dataTransfer.getData('application/x-folio'),
                  )
                  if (from && from.id !== f.id) move(from, f.path)
                }}
              >
                <button
                  className="leaf"
                  title={f.path}
                  aria-expanded={isDir ? expanded : undefined}
                  onClick={() => {
                    if (multi) {
                      pick(picked.includes(f.id) ? picked.filter((x) => x !== f.id) : [...picked, f.id])
                      return
                    }
                    if (isDir) {
                      toggle(closed, f.id)
                      setFolder(f.path)
                    } else {
                      setFolder(folderOf(f.path))
                      select(f)
                    }
                  }}
                >
                  {multi && (
                    <input type="checkbox" readOnly tabIndex={-1} checked={picked.includes(f.id)} />
                  )}
                  {isDir ? (
                    expanded ? (
                      <ChevronDown className="caret" />
                    ) : (
                      <ChevronRight className="caret" />
                    )
                  ) : (
                    <span className="indent" />
                  )}
                  {isDir && vault.icons[f.id] ? (
                    <span>{vault.icons[f.id]}</span>
                  ) : (
                    <Icon style={{ color: vault.colours[f.id] }} />
                  )}
                  <span className="trim">{isDir ? leaf(f.path) : title(f.path)}</span>
                  {f.deferred && <Cloud aria-label="Online only" />}
                </button>
                <IconButton label={'Options for ' + leaf(f.path)} onClick={() => more([f])}>
                  <Ellipsis />
                </IconButton>
              </div>
            )
          })}
        </div>
      </div>
      <div className="treeBottom">
        <button className="leaf" onClick={() => go('trash')}>
          <Trash2 />
          Trash
        </button>
        <span>
          {count} {count === 1 ? 'note' : 'notes'}
        </span>
      </div>
    </div>
  )
}
export function Tabs({
  tabs,
  active,
  choose,
  remove,
  panel,
  info,
  page,
  small,
  saveState,
  extras,
}: {
  tabs: Entry[]
  active: string
  choose: (file: Entry) => void
  remove: (file: Entry) => void
  panel: () => void
  info: () => void
  page: Page
  small: boolean
  saveState: string
  extras?: ReactNode
}) {
  const [label, Icon] = pages[page]
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const scroller = strip.current
    const selected = scroller?.querySelector<HTMLElement>('.tab.current')
    if (!scroller || !selected || small) return
    // Only scroll the file strip. The editor and its text selection must stay put.
    const reveal = () => {
      const viewport = scroller.getBoundingClientRect()
      const tab = selected.getBoundingClientRect()
      if (tab.left < viewport.left) scroller.scrollLeft += tab.left - viewport.left
      else if (tab.right > viewport.right) scroller.scrollLeft += tab.right - viewport.right
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(scroller)
    observer.observe(selected)
    return () => observer.disconnect()
  }, [active, page, small, tabs.length])
  return (
    <header className="tabs">
      <IconButton label="Toggle files" onClick={panel}>
        <PanelLeft />
      </IconButton>
      <div className="tabScroll" ref={strip}>
        {page !== 'files' && (
          <div className="tab current">
            <Icon />
            {label}
          </div>
        )}
        {tabs
          .filter((f) => !small || (page === 'files' && f.id === active))
          .map((f) => (
            <div key={f.id} className={'tab ' + (page === 'files' && active === f.id ? 'current' : '')}>
              <button
                className="trim"
                title={f.path}
                aria-current={page === 'files' && active === f.id ? 'page' : undefined}
                onClick={() => choose(f)}
              >
                {f.kind === 'canvas' ? (
                  <LayoutDashboard />
                ) : f.kind === 'asset' ? (
                  <Paperclip />
                ) : (
                  <FileText />
                )}
                <span className="trim">{title(f.path)}</span>
                {small && <small className="trim saveState">{saveState}</small>}
              </button>
              <IconButton label={'Close ' + title(f.path)} onClick={() => remove(f)}>
                <X />
              </IconButton>
            </div>
          ))}
      </div>
      {extras}
      {page === 'files' && tabs.find((f) => f.id === active)?.kind === 'note' && (
        <IconButton label="Note details" onClick={info}>
          <PanelRight />
        </IconButton>
      )}
    </header>
  )
}
export function RecentIcon() {
  return <Clock3 />
}

export function FileDrawer({ children, close }: { children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label="File browser"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && e.clientX > e.currentTarget.getBoundingClientRect().right)
          close()
      }}
    >
      {children}
    </dialog>
  )
}
