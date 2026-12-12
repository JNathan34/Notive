import type { Network, Vertex } from './index.ts'
import type { GraphOptions } from '../types/index.ts'
const palette = ['#43897e', '#ba7146', '#7478bc', '#b4657a', '#5187b0', '#978339', '#668e48', '#9562a6']
const hue = (s: string) =>
  palette[[...s].reduce((x, c) => (x * 31 + c.charCodeAt(0)) % 8000, 0) % palette.length]
export type Camera = { x: number; y: number; k: number }
export type Point = { x: number; y: number }
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
export function fitGraph(nodes: Vertex[], width: number, height: number): Camera {
  if (!nodes.length) return { x: 0, y: 0, k: 1 }
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity
  for (const n of nodes) {
    x = Math.min(x, n.x)
    y = Math.min(y, n.y)
    r = Math.max(r, n.x)
    b = Math.max(b, n.y)
  }
  const k = Math.min(
    1.62,
    Math.max(0.005, (width - 90) / (r - x + 120)),
    Math.max(0.005, (height - 85) / (b - y + 110)),
  )
  return { x: width / 2 - ((x + r) * k) / 2, y: height / 2 - ((y + b) * k) / 2, k }
}
export function hitIndex(nodes: Vertex[]) {
  const buckets = new Map<string, Vertex[]>()
  const cell = 190
  if (nodes.length > 600)
    for (const n of nodes) {
      const key = Math.floor(n.x / cell) + '/' + Math.floor(n.y / cell)
      const slot = buckets.get(key) ?? []
      slot.push(n)
      buckets.set(key, slot)
    }
  return (p: Point, { x, y, k }: Camera) => {
    let d = 22 * 22,
      v: Vertex | undefined
    const px = (p.x - x) / k,
      py = (p.y - y) / k,
      t = 22 / k
    function inspect(group?: Vertex[]) {
      if (!group) return
      for (const n of group) {
        const dist = ((n.x - px) * k) ** 2 + ((n.y - py) * k) ** 2
        if (dist < d) {
          d = dist
          v = n
        }
      }
    }
    if (!buckets.size) inspect(nodes)
    else
      for (let i = Math.floor((px - t) / cell); i <= Math.floor((px + t) / cell); i++) {
        for (let j = Math.floor((py - t) / cell); j <= Math.floor((py + t) / cell); j++)
          inspect(buckets.get(i + '/' + j))
      }
    return v
  }
}
type Box = { left: number; right: number; top: number; bottom: number }
export class LabelSpace {
  private cells = new Map<number, Box[]>()
  private columns: number
  constructor(width: number) {
    this.columns = Math.ceil(width / 80) + 6
  }
  private visit(box: Box, fn: (key: number) => boolean) {
    for (let y = Math.floor(box.top / 32); y <= Math.floor(box.bottom / 32); y++) {
      for (let x = Math.floor(box.left / 80); x <= Math.floor(box.right / 80); x++) {
        if (fn(y * this.columns + x)) return true
      }
    }
    return false
  }
  collides(box: Box) {
    return this.visit(
      box,
      (key) =>
        !!this.cells
          .get(key)
          ?.some(
            (b) => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top,
          ),
    )
  }
  reserve(box: Box) {
    this.visit(box, (key) => {
      const slot = this.cells.get(key) ?? []
      slot.push(box)
      this.cells.set(key, slot)
      return false
    })
  }
}
interface Theme {
  ink: string
  background: string
  accent: string
  colours: Map<string, string>
}
export function paint(
  ctx: Context,
  data: Network,
  camera: Camera,
  width: number,
  height: number,
  g: GraphOptions,
  theme: Theme,
  focus: string,
  search = '',
  hot?: Vertex,
  gpu = false,
) {
  const { nodes, edges } = data,
    { x, y, k } = camera,
    { ink, background, accent, colours } = theme
  const term = search.toLocaleLowerCase()
  ctx.clearRect(0, 0, width, height)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(k, k)
  if (!gpu && g.weight > 0) {
    ctx.lineWidth = 1 / k
    ctx.strokeStyle = ink
    ctx.globalAlpha = (edges.length > 3000 ? 0.1 : 0.49) * g.weight
    ctx.beginPath()
    let count = 0
    for (const [a, b] of edges) {
      const from = nodes[a],
        to = nodes[b]
      if (
        Math.max(from.x, to.x) * k + x < 0 ||
        Math.min(from.x, to.x) * k + x > width ||
        Math.max(from.y, to.y) * k + y < 0 ||
        Math.min(from.y, to.y) * k + y > height
      )
        continue
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      if (++count % 2000 === 0) {
        ctx.stroke()
        ctx.beginPath()
      }
    }
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  const linked = new Set<number>()
  if (hot || focus) {
    ctx.strokeStyle = accent
    ctx.lineWidth = 1.6 / k
    ctx.globalAlpha = hot ? 0.88 : 0.56
    ctx.beginPath()
    for (const [a, b] of edges)
      if (hot ? nodes[a] === hot || nodes[b] === hot : nodes[a].id === focus || nodes[b].id === focus) {
        linked.add(a)
        linked.add(b)
        if (g.weight > 0) {
          ctx.moveTo(nodes[a].x, nodes[a].y)
          ctx.lineTo(nodes[b].x, nodes[b].y)
        }
      }
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  ctx.font = `${12 / k}px Inter, sans-serif`
  ctx.textAlign = 'center'
  const occupied = new LabelSpace(width),
    batches = new Map<string, Path2D>(),
    labels: { n: Vertex; radius: number; active: boolean; priority: number }[] = []
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.x * k + x < -80 || n.y * k + y < -40 || n.x * k + x > width + 80 || n.y * k + y > height + 40)
      continue
    const active = hot === n || focus === n.id || (!!term && n.path.toLocaleLowerCase().includes(term))
    const radius =
      Math.min(24, 5 + Math.sqrt(n.degree) * 2.7) * g.radius + (nodes.length > 10000 ? 0.85 : 1.4) / k
    const colour = n.missing ? background : (colours.get(n.group) ?? hue(n.group))
    if (k < 0.22 && !active && !n.missing) {
      let path = batches.get(colour)
      if (!path) {
        path = new Path2D()
        batches.set(colour, path)
      }
      path.moveTo(n.x + radius, n.y)
      path.arc(n.x, n.y, radius, 0, Math.PI * 2)
      continue
    }
    ctx.fillStyle = colour
    ctx.globalAlpha = (term || hot) && !active && !linked.has(i) ? 0.32 : 1
    ctx.beginPath()
    ctx.arc(n.x, n.y, radius, 0, Math.PI * 2)
    ctx.fill()
    if (n.missing || active) {
      ctx.strokeStyle = n.missing ? '#c06045' : accent
      ctx.lineWidth = 1.9 / k
      ctx.beginPath()
      ctx.arc(n.x, n.y, radius + (active ? 4 / k : 0), 0, Math.PI * 2)
      ctx.stroke()
    }
    const sx = n.x * k + x,
      sy = n.y * k + y,
      r = radius * k + (active ? 6 : 2)
    if (k > 0.28 || active) {
      occupied.reserve({ left: sx - r, top: sy - r, right: sx + r, bottom: sy + r })
      labels.push({
        n,
        radius: r,
        active,
        priority: n === hot ? 4 : focus === n.id ? 3 : active ? 2 : linked.has(i) ? 1 : 0,
      })
    }
  }
  ctx.globalAlpha = term ? 0.25 : 1
  for (const [colour, path] of batches) {
    ctx.fillStyle = colour
    ctx.fill(path)
  }
  ctx.restore()
  ctx.save()
  ctx.font = '12px Inter, sans-serif'
  ctx.lineWidth = 4
  ctx.strokeStyle = background
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  labels.sort((a, b) => b.priority - a.priority || b.n.degree - a.n.degree)
  let budget = Math.max(12, Math.ceil((width * height) / 1850))
  for (const { n, radius, active } of labels) {
    if (!budget) break
    const label = n.name.length > 28 ? n.name.slice(0, 25) + '…' : n.name
    const half = Math.ceil(ctx.measureText(label).width / 2) + 5
    const cx = n.x * k + x,
      cy = n.y * k + y,
      off = radius + 12
    const candidates = [
      [cx, cy + off],
      [cx, cy - off],
      [cx + half + radius + 3, cy],
      [cx - half - radius - 3, cy],
    ]
    for (const [px, py] of candidates) {
      const box = { left: px - half, top: py - 9, right: px + half, bottom: py + 9 }
      if (
        box.left < 0 ||
        box.right > width ||
        box.top < 0 ||
        box.bottom > height ||
        occupied.collides(box)
      )
        continue
      occupied.reserve(box)
      ctx.globalAlpha = (term || hot) && !active ? 0.45 : 1
      ctx.strokeText(label, px, py)
      ctx.fillText(label, px, py)
      budget--
      break
    }
  }
  ctx.restore()
}
