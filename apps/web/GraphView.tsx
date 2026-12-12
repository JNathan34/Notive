import { useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, Scan, Search, Settings2, Bookmark, Network, ListTree } from 'lucide-react'
import type { Vertex, Network as MapData } from '../../packages/graph/index.ts'
import type { Entry, GraphOptions, Vault } from '../../packages/types/index.ts'
import { IconButton } from '../../packages/ui/controls.tsx'
import { title } from '../../packages/security/paths.ts'
import { fitGraph, hitIndex, paint, type Camera, type Point } from '../../packages/graph/paint.ts'
import { edgeLayer } from '../../packages/graph/edge-layer.ts'
import { GraphBrowser } from './GraphBrowser.tsx'
import { countLabel } from '../../packages/graph/browse.ts'
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
interface Props {
  data?: MapData
  files: Entry[]
  focus: string
  options: GraphOptions
  set: (g: GraphOptions) => void
  tags: string[]
  vault: Vault
  save: () => void
  choose: (v: Vertex) => void
}
export function GraphView({ data, files, focus, options: g, set, tags, vault, save, choose }: Props) {
  const layer = useRef<HTMLCanvasElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null),
    cam = useRef<Camera>({ x: 0, y: 0, k: 1 })
  const [search, find] = useState(''),
    [settings, controls] = useState(false),
    [hover, over] = useState<Vertex>()
  const [browsing, browse] = useState(false)
  const [announcement, announce] = useState('')
  const methods = useRef({ zoom: (_factor: number) => {}, fit: () => {}, reveal: (_n: Vertex) => {} })
  const current = useRef({ g, search, choose, focus, files, vault })
  current.current = { g, search, choose, focus, files, vault }
  const repaint = useRef(() => {})
  const patch = (p: Partial<GraphOptions>) => set({ ...g, ...p })
  useEffect(() => {
    const el = canvas.current,
      ctx = el?.getContext('2d')
    if (!el || !ctx || !data) return
    let width = 0,
      height = 0,
      frame = 0,
      hot: Vertex | undefined,
      origin: Point | undefined,
      drag = false
    const { nodes } = data,
      gpu = edgeLayer(layer.current, data),
      hit = hitIndex(nodes)
    const tints = new Map(
      files
        .filter((f) => f.kind === 'folder' && vault.colours[f.id])
        .map((f) => [f.path, vault.colours[f.id]]),
    )
    const touches = new Map<number, Point>()
    const point = (e: MouseEvent) => {
      const b = el.getBoundingClientRect()
      return { x: e.clientX - b.left, y: e.clientY - b.top }
    }
    const draw = () => {
      frame = 0
      const { search, g, focus } = current.current
      const style = getComputedStyle(el)
      const ink = style.getPropertyValue('--ink'),
        background = style.getPropertyValue('--bg'),
        accent = style.getPropertyValue('--accentInk')
      const accelerated = gpu?.draw(
        cam.current,
        width,
        height,
        g.weight,
        document.documentElement.dataset.theme === 'dark',
      )
      paint(
        ctx,
        data,
        cam.current,
        width,
        height,
        g,
        { ink, background, accent, colours: tints },
        focus,
        search,
        hot,
        accelerated,
      )
    }
    const request = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    repaint.current = request
    const fit = () => {
      cam.current = fitGraph(nodes, width, height)
      request()
    }
    const scale = (factor: number, origin: Point = { x: width / 2, y: height / 2 }) => {
      const { x, y, k } = cam.current,
        next = Math.max(0.01, Math.min(6, k * factor))
      cam.current = {
        k: next,
        x: origin.x - ((origin.x - x) * next) / k,
        y: origin.y - ((origin.y - y) * next) / k,
      }
      request()
    }
    const resize = new ResizeObserver(() => {
      width = el.clientWidth
      height = el.clientHeight
      const dpr = Math.min(2, devicePixelRatio)
      el.width = width * dpr
      el.height = height * dpr
      if (layer.current) {
        layer.current.width = el.width
        layer.current.height = el.height
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      fit()
    })
    resize.observe(el)
    const nearest = (p: Point) => hit(p, cam.current)
    const highlight = (n?: Vertex) => {
      if (hot === n) return
      hot = n
      over(n)
      el.style.cursor = n ? 'pointer' : 'grab'
      request()
    }
    let selected = -1
    over(undefined)
    announce('')
    const reveal = (node: Vertex) => {
      selected = nodes.indexOf(node)
      if (selected < 0) return
      const k = Math.max(0.8, cam.current.k)
      cam.current = { x: width / 2 - k * node.x, y: height / 2 - k * node.y, k }
      highlight(node)
      announce(
        node.path +
          ', ' +
          countLabel(node.degree, 'connection') +
          ', node ' +
          (selected + 1) +
          ' of ' +
          nodes.length,
      )
      request()
    }
    methods.current = { zoom: scale, fit, reveal }
    const keydown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !nodes.length) return
      const k = e.key
      const delta =
        k === 'ArrowRight' || k === 'ArrowDown' ? 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 0
      if (delta) {
        const next =
          selected < 0
            ? delta === 1
              ? 0
              : nodes.length - 1
            : (selected + delta + nodes.length) % nodes.length
        reveal(nodes[next])
      } else if (k === 'Home') reveal(nodes[0])
      else if (k === 'End') reveal(nodes[nodes.length - 1])
      else if (k === '+' || k === '=') scale(1.3)
      else if (k === '-') scale(0.77)
      else if (k === '0') {
        selected = -1
        highlight()
        announce('Graph fitted')
        fit()
      } else if (k === 'Enter' && nodes[selected]) current.current.choose(nodes[selected])
      else if (k === 'Enter' || k === ' ') browse(true)
      else return
      e.preventDefault()
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      scale(Math.exp(-e.deltaY * 0.0016), point(e))
    }
    const down = (e: PointerEvent) => {
      selected = -1
      announce('')
      el.setPointerCapture(e.pointerId)
      touches.set(e.pointerId, point(e))
      origin = point(e)
      drag = touches.size > 1
    }
    const move = (e: PointerEvent) => {
      const prev = touches.get(e.pointerId),
        p = point(e)
      if (!prev) {
        if (selected >= 0) {
          if (!(e.movementX || e.movementY)) return
          selected = -1
          announce('')
        }
        highlight(nearest(p))
        return
      }
      const other = [...touches].find(([id]) => id !== e.pointerId)?.[1]
      if (other) scale(distance(p, other) / Math.max(1, distance(prev, other)), center(p, other))
      else {
        cam.current.x += p.x - prev.x
        cam.current.y += p.y - prev.y
      }
      if (origin && distance(origin, p) > 5) drag = true
      touches.set(e.pointerId, p)
      request()
    }
    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId)
      const n = nearest(point(e))
      if (!drag && n && e.type === 'pointerup') current.current.choose(n)
      if (!touches.size) origin = undefined
    }
    const leave = () => {
      if (selected < 0) highlight()
    }
    el.addEventListener('keydown', keydown)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('pointerleave', leave)
    return () => {
      el.removeEventListener('keydown', keydown)
      gpu?.dispose()
      resize.disconnect()
      cancelAnimationFrame(frame)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('pointerleave', leave)
    }
  }, [data])
  useEffect(() => {
    repaint.current()
  }, [search, g, focus, vault])
  const folders = useMemo(() => files.filter((f) => !f.deleted && f.kind === 'folder'), [files])
  const choices = useMemo(() => {
    if (!data || !search) return []
    const term = search.toLowerCase()
    const matches: Vertex[] = []
    for (const node of data.nodes) {
      if (node.path.toLowerCase().includes(term)) matches.push(node)
      if (matches.length === 8) break
    }
    return matches
  }, [data, search])
  return (
    <div className="graphWrap">
      <div className="graphHead row">
        <Network />
        <h1>Graph</h1>
        <select
          aria-label="Graph view"
          value={g.mode}
          onChange={(e) => patch({ mode: e.target.value as GraphOptions['mode'], value: '' })}
        >
          <option value="all">Entire vault</option>
          <option value="local" disabled={!focus}>
            Local graph
          </option>
          <option value="folder">Folder or project</option>
          <option value="tag">Tag</option>
          <option value="custom">Search filter</option>
          <option value="hubs">Highly linked</option>
          <option value="orphans">Orphans</option>
          <option value="missing">Unresolved</option>
        </select>
        {g.mode === 'local' && (
          <select
            aria-label="Depth"
            value={g.depth}
            onChange={(e) => patch({ depth: Number(e.target.value) })}
          >
            {[1, 2, 3, 4, 5].map((x) => (
              <option key={x} value={x}>
                {x} hops
              </option>
            ))}
          </select>
        )}
        {['folder', 'tag'].includes(g.mode) && (
          <select
            aria-label="Graph group"
            value={g.value}
            onChange={(e) => patch({ value: e.target.value })}
          >
            <option value="">All</option>
            {(g.mode === 'tag' ? tags : folders.map((f) => f.path)).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {g.mode === 'custom' && (
          <input
            aria-label="Filter"
            placeholder="Filter…"
            value={g.value}
            onChange={(e) => patch({ value: e.target.value })}
          />
        )}
        <span className="grow" />
        <IconButton
          label="Browse graph"
          disabled={!data?.nodes.length}
          onClick={() => {
            controls(false)
            browse(true)
          }}
        >
          <ListTree />
        </IconButton>
        <IconButton label="Graph settings" aria-pressed={settings} onClick={() => controls(!settings)}>
          <Settings2 />
        </IconButton>
        <IconButton label="Save graph settings" onClick={save}>
          <Bookmark />
        </IconButton>
      </div>
      <div className="graphPlot">
        {!!data && data.edges.length >= 3000 && <canvas aria-hidden="true" ref={layer} />}
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label="Note network. Arrows change node. Enter opens a note. Space browses connections. Plus and minus zoom. Zero fits the map."
        />
        <span className="sr-only" role="status" aria-live="polite">
          {announcement}
        </span>
        {data && browsing && (
          <GraphBrowser
            data={data}
            focus={hover?.id ?? focus}
            close={() => browse(false)}
            choose={choose}
            reveal={(node) => {
              find('')
              requestAnimationFrame(() => {
                canvas.current?.focus()
                methods.current.reveal(node)
              })
            }}
          />
        )}
        {!!data && !data.nodes.length && <div className="emptyGraph">No notes match this view.</div>}
        <div className="graphSearch">
          <label>
            <Search />
            <input
              type="search"
              aria-label="Highlight nodes"
              placeholder="Find a node…"
              value={search}
              onChange={(e) => find(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && choices?.[0]) choose(choices[0])
              }}
            />
          </label>
          {search &&
            choices?.map((n) => (
              <button key={n.id} onClick={() => choose(n)}>
                {n.path}
              </button>
            ))}
        </div>
        {settings && (
          <div className="graphSettings stack">
            <label className="field">
              Colour by
              <select
                value={g.colour}
                onChange={(e) => patch({ colour: e.target.value as GraphOptions['colour'] })}
              >
                <option value="folder">Folder</option>
                <option value="tag">First tag</option>
              </select>
            </label>
            <label className="field">
              Relationships
              <select
                value={g.relation ?? 'all'}
                onChange={(e) => patch({ relation: e.target.value as GraphOptions['relation'] })}
              >
                <option value="all">All links</option>
                <option value="mutual">Mutual links</option>
                <option value="link">References</option>
                <option value="embed">Embeds</option>
              </select>
            </label>
            <label className="field">
              Note type
              <select
                value={g.category ?? 'all'}
                onChange={(e) => patch({ category: e.target.value as GraphOptions['category'] })}
              >
                <option value="all">All notes</option>
                <option value="person">People</option>
                <option value="project">Projects</option>
                <option value="task">With tasks</option>
              </select>
            </label>
            <label className="field">
              Minimum links · {g.minimum ?? 0}
              <input
                type="range"
                min="0"
                max="20"
                step="1"
                value={g.minimum ?? 0}
                onChange={(e) => patch({ minimum: +e.target.value })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={!!g.attachments}
                onChange={(e) => patch({ attachments: e.target.checked })}
              />
              Attachments
            </label>
            <label className="field">
              Node size
              <input
                type="range"
                min=".4"
                max="2.4"
                step=".1"
                value={g.radius}
                onChange={(e) => patch({ radius: +e.target.value })}
              />
            </label>
            <label className="field">
              Connections
              <input
                type="range"
                min="0"
                max="1"
                step=".05"
                value={g.weight}
                onChange={(e) => patch({ weight: +e.target.value })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={g.isolate}
                onChange={(e) => patch({ isolate: e.target.checked })}
              />
              Include isolated notes
            </label>
          </div>
        )}
        <div className="zoom">
          <IconButton label="Zoom in" onClick={() => methods.current.zoom(1.3)}>
            <Plus />
          </IconButton>
          <IconButton label="Zoom out" onClick={() => methods.current.zoom(0.77)}>
            <Minus />
          </IconButton>
          <IconButton label="Fit graph" onClick={() => methods.current.fit()}>
            <Scan />
          </IconButton>
        </div>
        <div className="legend">
          {data
            ? countLabel(data.nodes.length, 'node') +
              ' · ' +
              countLabel(data.edges.length, 'connection')
            : 'Arranging graph…'}
        </div>
        {hover && (
          <div className="hoverCard">
            <b>{title(hover.path)}</b>
            <small>{countLabel(hover.degree, 'connection')}</small>
            <p>{files.find((f) => f.id === hover.id)?.text.slice(0, 155)}</p>
          </div>
        )}
      </div>
    </div>
  )
}
