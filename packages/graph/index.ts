import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceCenter,
  forceCollide,
  type SimulationNodeDatum,
  type SimulationLinkDatum,
} from 'd3-force'
import { folderOf, inside, title } from '../security/paths.ts'
import type { GraphOptions } from '../types/index.ts'
import type { SearchIndex } from '../search/index.ts'

export type Vertex = {
  id: string
  name: string
  path: string
  group: string
  degree: number
  x: number
  y: number
  missing?: boolean
  from?: string
}
export interface Network {
  nodes: Vertex[]
  edges: [number, number][]
}
export const defaults: GraphOptions = {
  mode: 'all',
  value: '',
  depth: 1,
  radius: 1,
  weight: 0.5,
  isolate: true,
  colour: 'folder',
}
export function neighbours(index: SearchIndex, start: string, depth: number) {
  const visible = new Set<string>([start])
  let previous = [start]
  for (let i = 0; i < Math.min(8, depth); i++) {
    const next: string[] = []
    for (const id of previous) {
      for (const to of [
        ...(index.links.outgoing.get(id) ?? []),
        ...(index.links.incoming.get(id) ?? []),
      ]) {
        if (!visible.has(to)) {
          next.push(to)
          visible.add(to)
        }
      }
    }
    previous = next
  }
  return visible
}
export function layout(index: SearchIndex, focus: string, options: GraphOptions): Network {
  const l = index.links,
    nodes: Vertex[] = [],
    edges: [number, number][] = [],
    positions = new Map<string, number>()
  const { mode, value, depth } = options
  const wanted =
    mode === 'local'
      ? neighbours(index, focus, depth)
      : mode === 'custom'
        ? new Set(index.find(value, l.entries.size).map((h) => h.id))
        : null
  for (const [id, f] of l.entries) {
    if (
      (f.kind !== 'note' && !(options.attachments && f.kind === 'asset')) ||
      (wanted && !wanted.has(id))
    )
      continue
    const tags = l.analyses.get(id)?.tags ?? []
    if (options.category && options.category !== 'all') {
      const analysis = l.analyses.get(id)!
      if (
        options.category === 'task'
          ? !analysis.tasks.length
          : analysis.properties.type !== options.category && !tags.includes(options.category)
      )
        continue
    }
    const degree = (l.incoming.get(id)?.size ?? 0) + (l.outgoing.get(id)?.size ?? 0)
    if (degree < (options.minimum ?? 0) || (mode === 'hubs' && degree < 3)) continue
    const missing = l.unresolved.get(id) ?? []
    if (
      (mode === 'folder' && !inside(f.path, value)) ||
      (mode === 'tag' && value && !tags.includes(value)) ||
      (mode === 'orphans' && degree) ||
      (mode === 'missing' && !missing.length)
    )
      continue
    if (!options.isolate && !degree && !missing.length && mode !== 'orphans') continue
    positions.set(id, nodes.length)
    nodes.push({
      id,
      name: title(f.path),
      path: f.path,
      group: options.colour === 'folder' ? folderOf(f.path) : (tags[0] ?? ''),
      degree,
      x: 0,
      y: 0,
    })
  }
  for (const [id, idx] of positions) {
    for (const to of l.outgoing.get(id) ?? []) {
      const j = positions.get(to)
      if (j === undefined || j === idx) continue
      if (options.relation === 'mutual' && !l.outgoing.get(to)?.has(id)) continue
      if (options.relation === 'link' || options.relation === 'embed') {
        const embed = options.relation === 'embed'
        const from = l.entries.get(id)!
        const matches = l.analyses
          .get(id)
          ?.links.some(
            (ref) => ref.embed === embed && l.resolve(from, ref).some((note) => note.id === to),
          )
        if (!matches) continue
      }
      edges.push([idx, j])
    }
    if (mode === 'missing')
      for (const ref of l.unresolved.get(id) ?? []) {
        if (!ref.target) continue
        edges.push([idx, nodes.length])
        nodes.push({
          id: 'missing-' + nodes.length,
          name: ref.target,
          path: ref.target,
          group: '?',
          degree: 1,
          missing: true,
          from: id,
          x: 0,
          y: 0,
        })
      }
  }
  // Bounded, deterministic initial positions keep disconnected nodes visible.
  const order = nodes
    .map((_, i) => i)
    .sort((a, b) => nodes[b].degree - nodes[a].degree || nodes[a].group.localeCompare(nodes[b].group))
  order.forEach((idx, i) => {
    const d = 48 * Math.sqrt(i)
    nodes[idx].x = d * Math.cos(i * 2.39996)
    nodes[idx].y = d * Math.sin(i * 2.39996)
  })
  // For dense maps, cluster by group instead of running thousands of
  // force iterations. The largest groups occupy correspondingly larger cells.
  if (nodes.length >= 3000) {
    const groups = new Map<string, Vertex[]>()
    for (const i of order) {
      const group = nodes[i].group
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group)!.push(nodes[i])
    }
    const rows = [...groups.values()].sort((a, b) => b.length - a.length)
    const split = (from: number, to: number, x: number, y: number, w: number, h: number) => {
      if (to - from === 1) {
        const cluster = rows[from]
        const cols = Math.max(1, Math.ceil(Math.sqrt((cluster.length * w) / h))),
          count = Math.ceil(cluster.length / cols)
        for (let i = 0; i < cluster.length; i++) {
          cluster[i].x = x + w * (0.035 + (0.93 * ((i % cols) + 0.5)) / cols)
          cluster[i].y = y + h * (0.035 + (0.93 * (Math.floor(i / cols) + 0.5)) / count)
        }
        return
      }
      let total = 0,
        weight = 0,
        mid = from
      for (let i = from; i < to; i++) total += rows[i].length
      while (mid < to - 1 && weight < total / 2) weight += rows[mid++].length
      const fraction = weight / total
      if (w >= h) {
        split(from, mid, x, y, w * fraction, h)
        split(mid, to, x + w * fraction, y, w * (1 - fraction), h)
      } else {
        split(from, mid, x, y, w, h * fraction)
        split(mid, to, x, y + h * fraction, w, h * (1 - fraction))
      }
    }
    const side = Math.sqrt(nodes.length) * 73
    split(0, rows.length, -side * 0.6, -side * 0.45, side * 1.2, side * 0.9)
  }
  if (nodes.length > 1 && nodes.length < 3000) {
    const simulation = forceSimulation<Vertex & SimulationNodeDatum>(nodes)
      .stop()
      .force(
        'link',
        forceLink<Vertex, SimulationLinkDatum<Vertex>>(
          edges.map(([source, target]) => ({ source, target })),
        )
          .distance(108)
          .strength(0.55),
      )
      .force('charge', forceManyBody().strength(-420).distanceMax(600))
      .force('collision', forceCollide(32))
      .force('centre', forceCenter())
    simulation.tick(nodes.length > 800 ? 28 : 105)
  }
  return { nodes, edges }
}
