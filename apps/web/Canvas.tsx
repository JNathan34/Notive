import { Marked } from 'marked'
import { contentOf } from '../../packages/core/markdown.ts'
import {
  memo,
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  AlignLeft,
  ArrowUpRight,
  ArrowRight,
  Files,
  Frame,
  Link2,
  Plus,
  Minus,
  Scan,
  Trash2,
  Pencil,
  Check,
  X,
  Unlink,
  LayoutDashboard,
  Undo2,
  Redo2,
  Code2,
} from 'lucide-react'
import { IconButton, Modal, Danger } from '../../packages/ui/controls.tsx'
import { db } from '../../packages/storage/db.ts'
import { previewType } from '../../packages/security/preview.ts'
import { errorText, id, mediaType } from '../../packages/core/bytes.ts'
import { fold, leaf, pathOf, title } from '../../packages/security/paths.ts'
import {
  blankBoard,
  cardPath,
  connectCards,
  externalURL,
  fitBoard,
  moveCard,
  parseBoard,
  removeCard,
  route,
  serialise,
  zoomBoard,
  type Card,
  type Board,
  type Camera,
  type Arrow,
  type Position,
} from '../../packages/core/canvas.ts'
import type { Entry } from '../../packages/types/index.ts'
import './canvas.css'

type Catalogue = { files: Entry[]; open: (f: Entry) => void }
export function CanvasLibrary({ vault, files, open }: { vault: string } & Catalogue) {
  const list = files
    .filter((f) => !f.deleted && f.kind === 'canvas')
    .sort((a, b) => b.edited - a.edited)
  const [adding, add] = useState(false),
    [path, name] = useState(''),
    [problem, report] = useState(''),
    [busy, set] = useState(false)
  const create = async () => {
    if (busy) return
    set(true)
    try {
      const p = pathOf(path.replace(/\.canvas$/i, ''))
      const f = await db.create(vault, p + '.canvas', 'canvas', serialise(blankBoard()))
      open(f)
    } catch (e) {
      report(errorText(e))
    } finally {
      set(false)
    }
  }
  return (
    <section className="page narrow">
      <div className="row">
        <h1 className="grow">Canvas</h1>
        <button className="primary" onClick={() => add(true)}>
          <Plus />
          New canvas
        </button>
      </div>
      <p>
        Map ideas with cards, notes and arrows. Each board is a portable JSON Canvas file in this vault.
      </p>
      {list.length ? (
        <div className="menu">
          {list.map((f) => (
            <button key={f.id} onClick={() => open(f)}>
              <LayoutDashboard />
              <span className="trim grow">{f.path}</span>
              <small>{new Date(f.edited).toLocaleDateString()}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="notice">Create a canvas or open a .canvas file from your imported vault.</p>
      )}
      {adding && (
        <Modal title="New canvas" close={() => add(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void create()
            }}
          >
            <label className="field">
              Canvas path
              <input
                data-focus
                required
                value={path}
                onChange={(e) => name(e.target.value)}
                placeholder="Ideas/Workshop"
              />
            </label>
            <Danger message={problem} />
            <button className="primary" disabled={busy || !path.trim()}>
              Create canvas
            </button>
          </form>
        </Modal>
      )}
    </section>
  )
}

const colours = ['#c55d58', '#c67c38', '#af952b', '#479274', '#3983aa', '#9569b4']
function tint(input?: string) {
  if (!input) return 'var(--faint)'
  return colours[Number(input) - 1] ?? input
}
function Thumbnail({ f }: { f: Entry }) {
  const [url, set] = useState(''),
    [issue, report] = useState('')
  useEffect(() => {
    let uri = '',
      active = true
    if (f.blob)
      void db
        .blob(f.vault, f.blob)
        .then(async (b) => {
          const type = await previewType(f.path, b)
          if (!active) return
          if (!type?.startsWith('image/')) throw Error('No compatible image preview.')
          uri = URL.createObjectURL(b.slice(0, b.size, type))
          set(uri)
        })
        .catch((e) => report(errorText(e)))
    return () => {
      active = false
      URL.revokeObjectURL(uri)
    }
  }, [f.blob])
  if (issue) return <small>{issue}</small>
  return url ? <img src={url} alt={leaf(f.path)} draggable={false} /> : <small>Opening image…</small>
}
const lexer = new Marked()
const NoteExcerpt = memo(function NoteExcerpt({ text }: { text: string }) {
  const blocks = lexer
    .lexer(contentOf(text.slice(0, 8192)))
    .filter((t) => t.type === 'paragraph')
    .slice(0, 2)
  return (
    <span>
      {blocks
        .map((t) =>
          String('text' in t ? t.text : t.raw).replace(
            /!?\[\[([^\]\r\n]+)\]\]/g,
            (_, s: string) => s.split('|').at(-1) ?? s,
          ),
        )
        .join('\n\n')}
    </span>
  )
})
function CardBody({ n, file }: { n: Card; file?: Entry }) {
  if (n.type === 'text') return <span>{n.text.slice(0, 5000)}</span>
  if (n.type === 'group') return <b>{n.label || 'Group'}</b>
  if (n.type === 'link')
    return (
      <>
        <ArrowUpRight />
        <b>{externalURL(n.url)?.split('/')[2] ?? 'Blocked URL'}</b>
        <span>{n.url.slice(0, 600)}</span>
      </>
    )
  if (!file) return <span>Missing file · {n.file}</span>
  if (file.deferred) return <span>{file.path} · Online only</span>
  if (file.kind === 'asset' && mediaType(file.path).startsWith('image/'))
    return <Thumbnail key={file.rev} f={file} />
  return (
    <>
      <b>{title(file.path)}</b>
      <small>{file.path}</small>
      {file.kind === 'note' ? <NoteExcerpt text={file.text} /> : <span>Attachment</span>}
    </>
  )
}
function drawLabel(n: Card) {
  return (
    (n.type === 'text'
      ? n.text
      : n.type === 'file'
        ? n.file
        : n.type === 'group'
          ? n.label
          : n.url
    )?.slice(0, 80) || n.type
  )
}
type Model = { text: string; change: (s: string) => void; error: (s: string) => void } & Catalogue
export function CanvasView(props: Model) {
  const [source, show] = useState(false)
  const result = useMemo(() => {
    try {
      return { board: parseBoard(props.text) }
    } catch (e) {
      return { problem: errorText(e) }
    }
  }, [props.text])
  if (!result.board || source)
    return (
      <div className="page">
        {result.problem ? (
          <>
            <h2>Canvas preserved</h2>
            <p role="alert">{result.problem} The original file is available in File options.</p>
          </>
        ) : (
          <button className="secondary" onClick={() => show(false)}>
            Back to canvas
          </button>
        )}
        <pre className="diff">{props.text.slice(0, 160000)}</pre>
        {props.text.length > 160000 && (
          <small>
            Source preview limited to 160,000 characters. Export the file for the complete text.
          </small>
        )}
      </div>
    )
  return <BoardEditor {...props} board={result.board} source={() => show(true)} />
}

type Drag = {
  base: Board
  value: string
  start: Position
  node?: Card
  camera: Camera
  resize?: boolean
  dx: number
  dy: number
  pointer: number
}
type Dialog = { node: Card; edit: boolean } | { edge: Arrow }
const locate = (p: Position, camera: Camera) => ({
  x: Math.round((p.x - camera.x) / camera.k),
  y: Math.round((p.y - camera.y) / camera.k),
})
const centre = (el: HTMLElement | null) => ({
  x: (el?.clientWidth ?? 600) / 2,
  y: (el?.clientHeight ?? 400) / 2,
})
function BoardEditor({
  board,
  source,
  files,
  open,
  text,
  change,
  error,
}: Model & { board: Board; source: () => void }) {
  const host = useRef<HTMLDivElement>(null),
    marker = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [selected, pick] = useState(''),
    [drawing, connect] = useState(''),
    [dialog, setDialog] = useState<Dialog>()
  const origin = useRef(text)
  const edit = (value?: Dialog) => {
    if (!dialog) origin.current = text
    setDialog(value)
  }
  const stale = !!dialog && origin.current !== text
  const [camera, set] = useState<Camera>({ x: 0, y: 0, k: 1 }),
    [preview, previewMove] = useState<Board>()
  const drag = useRef<Drag | null>(null),
    points = useRef(new Map<number, Position>())
  const [lookup, find] = useState('')
  const timeline = useRef({ back: [] as string[], forward: [] as string[], current: text })
  const [deleteKey, confirm] = useState('')
  const live = preview ?? board
  const map = new Map(live.nodes.map((n) => [n.id, n]))
  const active = map.get(selected)
  const candidates = useMemo(
    () => files.filter((f) => !f.deleted && ['note', 'asset'].includes(f.kind)),
    [files],
  )
  const paths = useMemo(() => new Map(candidates.map((f) => [fold(f.path), f])), [candidates])
  const byPath = (path: string) => paths.get(cardPath(path) ?? '')
  const fit = () => {
    const el = host.current
    if (el) set(fitBoard(live.nodes, el.clientWidth, el.clientHeight))
  }
  useLayoutEffect(() => {
    fit()
    const el = host.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const b = el.getBoundingClientRect()
      set((c) =>
        zoomBoard(
          c,
          { x: e.clientX - b.left, y: e.clientY - b.top },
          Math.exp(-Math.max(-300, Math.min(300, e.deltaY)) * 0.002),
        ),
      )
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  useEffect(() => {
    if (timeline.current.current !== text) {
      timeline.current = { back: [], forward: [], current: text }
      confirm('')
      connect('')
      previewMove(undefined)
      drag.current = null
      if (dialog && 'edge' in dialog) {
        edit(undefined)
        error('A newer board arrived. Review its connections before editing.')
      }
    }
  }, [text])
  const commit = (next: Board) => {
    try {
      const value = serialise(next, text)
      const limit = Math.max(1, Math.min(40, Math.floor(12_000_000 / Math.max(1, value.length))))
      timeline.current = {
        back: [...timeline.current.back, text].slice(-limit),
        forward: [],
        current: value,
      }
      change(value)
      edit(undefined)
      confirm('')
      connect('')
    } catch (e) {
      error(errorText(e))
    }
  }
  function travel(undo: boolean) {
    const h = timeline.current
    const value = (undo ? h.back : h.forward).pop()
    if (!value || text !== h.current) return
    ;(undo ? h.forward : h.back).push(text)
    h.current = value
    change(value)
    pick('')
    connect('')
  }
  const begin = (type: Card['type'], position = centre(host.current), file?: Entry) => {
    const local = locate(position, camera)
    const w = type === 'group' ? 550 : type === 'file' ? 320 : 250,
      h = type === 'group' ? 370 : type === 'file' ? 215 : 152
    const place = {
      id: id(),
      x: local.x - Math.round(w / 2),
      y: local.y - Math.round(h / 2),
      width: w,
      height: h,
      color: type === 'group' ? '4' : undefined,
    }
    const node: Card =
      type === 'file'
        ? { ...place, type, file: file?.path ?? '' }
        : type === 'text'
          ? { ...place, type, text: '' }
          : type === 'group'
            ? { ...place, type, label: '' }
            : { ...place, type, url: '' }
    find('')
    connect('')
    if (file) {
      commit({ ...board, nodes: [...board.nodes, node] })
      pick(node.id)
    } else edit({ node, edit: false })
  }
  function pointer(e: ReactPointerEvent) {
    const bounds = host.current!.getBoundingClientRect()
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top }
  }
  function down(e: ReactPointerEvent, n?: Card, resize = false) {
    if (e.button !== 0) return
    e.stopPropagation()
    const p = pointer(e)
    if (drawing && n) {
      if (drawing !== n.id) {
        commit(connectCards(board, drawing, n.id))
        pick(n.id)
      } else connect('')
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    points.current.set(e.pointerId, p)
    if (points.current.size > 1) {
      drag.current = null
      previewMove(undefined)
      return
    }
    pick(n?.id ?? '')
    connect('')
    drag.current = {
      base: board,
      value: text,
      start: p,
      node: n,
      camera,
      resize,
      dx: 0,
      dy: 0,
      pointer: e.pointerId,
    }
  }
  function move(e: ReactPointerEvent) {
    const pts = points.current
    const prev = pts.get(e.pointerId)
    if (!prev) return
    const loc = pointer(e)
    pts.set(e.pointerId, loc)
    if (pts.size === 2) {
      const other = [...pts].find(([i]) => i !== e.pointerId)![1]
      const distance = (p: Position) => Math.max(10, Math.hypot(p.x - other.x, p.y - other.y))
      set((c) => zoomBoard(c, other, distance(loc) / distance(prev)))
      return
    }
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    const dx = loc.x - d.start.x,
      dy = loc.y - d.start.y
    if (!d.node) {
      set({ ...d.camera, x: d.camera.x + dx, y: d.camera.y + dy })
      return
    }
    d.dx = dx / d.camera.k
    d.dy = dy / d.camera.k
    previewMove(moveCard(d.base, d.node, d.dx, d.dy, d.resize))
  }
  function end(e: ReactPointerEvent, cancel = false) {
    points.current.delete(e.pointerId)
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    drag.current = null
    previewMove(undefined)
    if (!cancel && d.node && (Math.abs(d.dx) > 1 || Math.abs(d.dy) > 1)) {
      if (d.value !== text) {
        error('The canvas changed during this drag. Move the card again.')
        return
      }
      commit(moveCard(d.base, d.node, d.dx, d.dy, d.resize))
    }
  }
  function editCard(n: Card) {
    find('')
    edit({ node: { ...n }, edit: true })
  }
  function choose(n: Card) {
    if (drawing && drawing !== n.id) commit(connectCards(board, drawing, n.id))
    connect('')
    pick(n.id)
  }
  function saveCard(n: Card, replace: boolean) {
    if (n.type === 'link' && !externalURL(n.url)) {
      error('Use an HTTP or HTTPS address without credentials.')
      return
    }
    if (n.type === 'file' && !n.file) {
      error('Choose a vault file.')
      return
    }
    if (stale) {
      n = { ...n, id: id(), x: n.x + 40, y: n.y + 40 }
      replace = false
    }
    const nodes = replace
      ? board.nodes.map((old) => (old.id === n.id ? n : old))
      : n.type === 'group'
        ? [n, ...board.nodes]
        : [...board.nodes, n]
    commit({ ...board, nodes })
    pick(n.id)
  }
  const h = timeline.current
  const selectedFile = active?.type === 'file' ? byPath(active.file) : undefined
  const selectedLink = active?.type === 'link' ? externalURL(active.url) : undefined
  const cardDialog = dialog && 'node' in dialog ? dialog : undefined
  const edgeDialog = dialog && 'edge' in dialog ? dialog : undefined
  return (
    <section className="board" aria-label="Visual canvas">
      <div className="boardBar" role="toolbar" aria-label="Canvas tools">
        <IconButton label="Text card" onClick={() => begin('text')}>
          <AlignLeft />
        </IconButton>
        <IconButton label="Note or attachment" onClick={() => begin('file')}>
          <Files />
        </IconButton>
        <IconButton label="Web link" onClick={() => begin('link')}>
          <Link2 />
        </IconButton>
        <IconButton label="Group" onClick={() => begin('group')}>
          <Frame />
        </IconButton>
        <i />
        <IconButton label="Undo canvas change" disabled={!h.back.length} onClick={() => travel(true)}>
          <Undo2 />
        </IconButton>
        <IconButton
          label="Redo canvas change"
          disabled={!h.forward.length}
          onClick={() => travel(false)}
        >
          <Redo2 />
        </IconButton>
        <span className="grow" />
        <IconButton label="Zoom out" onClick={() => set(zoomBoard(camera, centre(host.current), 0.8))}>
          <Minus />
        </IconButton>
        <button className="plain" title="Fit canvas" onClick={fit}>
          {Math.round(camera.k * 100)}%
        </button>
        <IconButton label="Zoom in" onClick={() => set(zoomBoard(camera, centre(host.current), 1.25))}>
          <Plus />
        </IconButton>
        <IconButton label="Fit cards" onClick={fit}>
          <Scan />
        </IconButton>
        <IconButton label="View JSON source" onClick={source}>
          <Code2 />
        </IconButton>
      </div>
      <div
        className="boardPlot"
        ref={host}
        onPointerDown={(e) => down(e)}
        onPointerMove={move}
        onPointerUp={(e) => end(e)}
        onPointerCancel={(e) => end(e, true)}
        onLostPointerCapture={(e) => end(e, true)}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-folio')) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          const f = candidates.find((f) => f.id === e.dataTransfer.getData('application/x-folio'))
          if (f) {
            const b = e.currentTarget.getBoundingClientRect()
            begin('file', { x: e.clientX - b.left, y: e.clientY - b.top }, f)
          } else error('Drag a note or attachment from Files.')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            pick('')
            connect('')
          }
        }}
      >
        {!live.nodes.length && (
          <div className="boardIntro">
            <LayoutDashboard />
            <h2>Start with a card</h2>
            <p>Drag in a vault file, or use the toolbar above.</p>
          </div>
        )}
        <div
          className="boardSpace"
          style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.k})` }}
        >
          <svg className="boardEdges" width="1" height="1">
            <defs>
              <marker
                id={marker}
                viewBox="0 0 10 10"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
                refX="10"
                refY="5"
              >
                <path d="M0 0 L10 5 L0 10 Z" fill="context-stroke" />
              </marker>
            </defs>
            {live.edges.map((e) => {
              const a = map.get(e.fromNode),
                b = map.get(e.toNode)
              if (!a || !b) return null
              const p = route(a, b, e),
                tip = 'url(#' + marker + ')'
              return (
                <g
                  key={e.id}
                  role="button"
                  aria-label={'Connection from ' + drawLabel(a) + ' to ' + drawLabel(b)}
                  tabIndex={0}
                  onPointerDown={(ev) => ev.stopPropagation()}
                  onClick={() => edit({ edge: e })}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter') edit({ edge: e })
                  }}
                >
                  <path
                    d={p.d}
                    fill="none"
                    stroke={tint(e.color)}
                    strokeWidth="2.4"
                    markerStart={e.fromEnd === 'arrow' ? tip : undefined}
                    markerEnd={e.toEnd === 'none' ? undefined : tip}
                  />
                  <path
                    d={p.d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={Math.max(14, 16 / camera.k)}
                  />
                  {e.label && (
                    <text x={p.x} y={p.y} textAnchor="middle">
                      {e.label.slice(0, 160)}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
          {live.nodes.map((n) => (
            <div
              className={'boardCard ' + n.type}
              key={n.id}
              data-selected={selected === n.id}
              style={
                {
                  left: n.x,
                  top: n.y,
                  width: n.width,
                  height: n.height,
                  '--tint': tint(n.color),
                } as CSSProperties
              }
            >
              <button
                className="cardFace"
                aria-label={drawLabel(n)}
                onPointerDown={(e) => down(e, n)}
                onDoubleClick={() => editCard(n)}
                onClick={(e) => {
                  if (e.detail === 0) choose(n)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !drawing) {
                    e.preventDefault()
                    editCard(n)
                  }
                  if (!e.key.startsWith('Arrow')) return
                  e.preventDefault()
                  const delta = e.shiftKey ? 40 : 8
                  commit(
                    moveCard(
                      board,
                      n,
                      e.key === 'ArrowLeft' ? -delta : e.key === 'ArrowRight' ? delta : 0,
                      e.key === 'ArrowUp' ? -delta : e.key === 'ArrowDown' ? delta : 0,
                      e.altKey,
                    ),
                  )
                  pick(n.id)
                }}
              >
                <CardBody n={n} file={n.type === 'file' ? byPath(n.file) : undefined} />
              </button>
              {n.id === selected && (
                <div aria-hidden className="cardGrip" onPointerDown={(e) => down(e, n, true)} />
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="boardBar boardBottom">
        {drawing ? (
          <>
            <span className="trim grow" role="status">
              Select a second card
            </span>
            <button className="plain" onClick={() => connect('')}>
              <X />
              Cancel
            </button>
          </>
        ) : active ? (
          <>
            <span className="trim grow">{drawLabel(active)}</span>
            {selectedFile && (
              <button className="plain" onClick={() => open(selectedFile)}>
                Open
                <ArrowUpRight />
              </button>
            )}
            {selectedLink && (
              <a href={selectedLink} target="_blank" rel="noreferrer noopener">
                Visit site
              </a>
            )}
            <IconButton label="Edit card" onClick={() => editCard(active)}>
              <Pencil />
            </IconButton>
            <IconButton
              label="Connect cards"
              disabled={live.nodes.length < 2}
              onClick={() => connect(selected)}
            >
              <ArrowRight />
            </IconButton>
            <IconButton label="Remove card" onClick={() => confirm(selected)}>
              <Trash2 />
            </IconButton>
          </>
        ) : (
          <>
            <small className="grow">
              {live.nodes.length} {live.nodes.length === 1 ? 'card' : 'cards'} · {live.edges.length}{' '}
              {live.edges.length === 1 ? 'connection' : 'connections'}
            </small>
            <small>Drag to pan · Scroll or pinch to zoom</small>
          </>
        )}
      </div>
      {cardDialog && (
        <CardForm
          stale={stale}
          model={cardDialog}
          lookup={lookup}
          find={find}
          candidates={candidates}
          close={() => edit(undefined)}
          save={saveCard}
        />
      )}
      {edgeDialog && (
        <Modal title="Connection" close={() => edit(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const next = edgeDialog.edge
              commit({ ...board, edges: board.edges.map((x) => (x.id === next.id ? next : x)) })
            }}
          >
            <label className="field">
              Label
              <input
                data-focus
                value={edgeDialog.edge.label ?? ''}
                onChange={(e) => edit({ edge: { ...edgeDialog.edge, label: e.target.value } })}
              />
            </label>
            <label className="check">
              <input
                checked={edgeDialog.edge.toEnd !== 'none'}
                onChange={(e) =>
                  edit({ edge: { ...edgeDialog.edge, toEnd: e.target.checked ? 'arrow' : 'none' } })
                }
                type="checkbox"
              />
              Arrow at end
            </label>
            <label className="check">
              <input
                checked={edgeDialog.edge.fromEnd === 'arrow'}
                onChange={(e) =>
                  edit({ edge: { ...edgeDialog.edge, fromEnd: e.target.checked ? 'arrow' : 'none' } })
                }
                type="checkbox"
              />
              Arrow at start
            </label>
            <Paint
              value={edgeDialog.edge.color}
              set={(color) => edit({ edge: { ...edgeDialog.edge, color } })}
            />
            <div className="row">
              <button
                className="secondary"
                type="button"
                onClick={() =>
                  commit({ ...board, edges: board.edges.filter((x) => x.id !== edgeDialog.edge.id) })
                }
              >
                <Unlink />
                Disconnect
              </button>
              <span className="grow" />
              <button className="primary">Save connection</button>
            </div>
          </form>
        </Modal>
      )}
      {deleteKey && (
        <Modal title="Remove card?" close={() => confirm('')}>
          <p>
            This also removes the card’s connections. Linked files and other cards stay in the vault.
          </p>
          <button
            className="destructive"
            onClick={() => {
              commit(removeCard(board, deleteKey))
              pick('')
            }}
          >
            Remove card
          </button>
        </Modal>
      )}
    </section>
  )
}
function Paint({ value, set }: { value?: string; set: (v?: string) => void }) {
  return (
    <div className="paintRow" aria-label="Card colour">
      {['Default', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple'].map((name, i) => {
        const key = i ? String(i) : undefined,
          active = key === value
        return (
          <IconButton
            label={name}
            key={name}
            aria-pressed={active}
            style={{ background: tint(key) }}
            onClick={() => set(key)}
          >
            {active ? <Check /> : null}
          </IconButton>
        )
      })}
      <input
        type="color"
        aria-label="Custom colour"
        value={value?.startsWith('#') ? value : '#479274'}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  )
}
function CardForm({
  model,
  lookup,
  find,
  candidates,
  close,
  save,
  stale,
}: {
  stale: boolean
  model: { node: Card; edit: boolean }
  lookup: string
  find: (s: string) => void
  candidates: Entry[]
  close: () => void
  save: (n: Card, edit: boolean) => void
}) {
  const [n, update] = useState(model.node)
  const valid =
    n.type === 'link'
      ? !!externalURL(n.url)
      : n.type === 'file'
        ? !!n.file
        : n.type === 'text'
          ? !!n.text.trim()
          : true
  const choices =
    n.type === 'file' ? candidates.filter((f) => fold(f.path).includes(fold(lookup))).slice(0, 50) : []
  return (
    <Modal
      title={
        model.edit
          ? 'Edit card'
          : n.type === 'text'
            ? 'Text card'
            : n.type === 'group'
              ? 'Group'
              : n.type === 'link'
                ? 'Web link'
                : 'Note or attachment'
      }
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) save(n, model.edit)
        }}
      >
        {stale && (
          <p className="warning" role="alert">
            This board changed in another window. Save your edits as a separate card to keep both
            versions.
          </p>
        )}
        {n.type === 'text' && (
          <label className="field">
            Card text
            <textarea
              data-focus
              rows={6}
              required
              value={n.text}
              onChange={(e) => update({ ...n, text: e.target.value })}
            />
          </label>
        )}
        {n.type === 'group' && (
          <>
            <label className="field">
              Group label
              <input
                data-focus
                value={n.label ?? ''}
                onChange={(e) => update({ ...n, label: e.target.value })}
              />
            </label>
            <small>
              Drag and resize the frame around cards. Moving the group moves every card fully inside it.
            </small>
          </>
        )}
        {n.type === 'link' && (
          <label className="field">
            Website
            <input
              data-focus
              type="url"
              required
              placeholder="https://example.org"
              value={n.url}
              onChange={(e) => update({ ...n, url: e.target.value })}
            />
            <small>Only HTTP and HTTPS links are supported.</small>
          </label>
        )}
        {n.type === 'file' && (
          <>
            <label className="field">
              Search vault files
              <input data-focus value={lookup} onChange={(e) => find(e.target.value)} />
            </label>
            <div className="menu cardChoices">
              {choices.map((f) => (
                <button
                  type="button"
                  key={f.id}
                  aria-pressed={f.path === n.file}
                  onClick={() =>
                    update({ ...n, file: f.path, subpath: f.path === n.file ? n.subpath : undefined })
                  }
                >
                  <span className="grow trim">{f.path}</span>
                  {n.file === f.path && <Check />}
                </button>
              ))}
              {!choices.length && <p>No matching notes or attachments.</p>}
            </div>
            {n.file && <small>Selected · {n.file}</small>}
          </>
        )}
        <Paint value={n.color} set={(color) => update({ ...n, color })} />
        <button disabled={!valid} className="primary">
          {stale ? 'Save as separate card' : model.edit ? 'Save card' : 'Add card'}
        </button>
      </form>
    </Modal>
  )
}
