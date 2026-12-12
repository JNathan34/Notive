import { z } from 'zod'
import { ending, id } from './bytes.ts'
import { fold, pathOf } from '../security/paths.ts'

const key = z.string().min(1).max(256)
const side = z.enum(['top', 'bottom', 'left', 'right'])
const end = z.enum(['none', 'arrow'])
const point = z.int().min(-10_000_000).max(10_000_000)
const dimension = z.int().min(1).max(32768)
const color = z
  .string()
  .regex(/^([1-6]|#[\da-f]{6})$/i)
  .optional()
const common = { id: key, x: point, y: point, width: dimension, height: dimension, color }
const card = z.discriminatedUnion('type', [
  z.looseObject({ ...common, type: z.literal('text'), text: z.string() }),
  z.looseObject({
    ...common,
    type: z.literal('file'),
    file: z.string(),
    subpath: z.string().optional(),
  }),
  z.looseObject({ ...common, type: z.literal('link'), url: z.string() }),
  z.looseObject({
    ...common,
    type: z.literal('group'),
    label: z.string().optional(),
    background: z.string().optional(),
  }),
])
const edge = z.looseObject({
  id: key,
  fromNode: key,
  toNode: key,
  fromSide: side.optional(),
  toSide: side.optional(),
  fromEnd: end.optional(),
  toEnd: end.optional(),
  color,
  label: z.string().optional(),
})
const shape = z.looseObject({
  nodes: z.array(card).max(2000).default([]),
  edges: z.array(edge).max(6000).default([]),
})
export type Board = z.infer<typeof shape>
export type Card = z.infer<typeof card>
export type Arrow = z.infer<typeof edge>
export type Position = { x: number; y: number }
export type Camera = Position & { k: number }
export const blankBoard = (): Board => ({ nodes: [], edges: [] })
export function parseBoard(source: string): Board {
  if (source.length > 6 * 1024 * 1024) throw Error('This board is too large for the visual editor.')
  let raw: unknown
  try {
    raw = JSON.parse(source.replace(/^\uFEFF/, ''), (name, value) => {
      if (name === '__proto__' || name === 'constructor' || name === 'prototype')
        throw Error('Unsupported key')
      return value
    })
  } catch {
    throw Error('This file is not readable JSON Canvas data.')
  }
  const result = shape.safeParse(raw)
  if (!result.success)
    throw Error('Unsupported card, field or board size. Check the source in a JSON Canvas editor.')
  const board = result.data
  const keys = new Set<string>()
  for (const n of board.nodes) {
    if (keys.has(n.id)) throw Error('Duplicate card ID. No changes made.')
    keys.add(n.id)
  }
  const links = new Set<string>()
  for (const e of board.edges) {
    if (links.has(e.id) || !keys.has(e.fromNode) || !keys.has(e.toNode))
      throw Error('A connector has an invalid ID or endpoint.')
    links.add(e.id)
  }
  return board
}
export function serialise(board: Board, original = '') {
  const eol = ending(original)
  const text =
    (original.startsWith('\uFEFF') ? '\uFEFF' : '') +
    JSON.stringify(board, null, 2).replace(/\n/g, eol) +
    eol
  parseBoard(text)
  return text
}
export function externalURL(value: string) {
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return
    return url.href
  } catch {
    return
  }
}
export function cardPath(value: string) {
  try {
    return fold(pathOf(value))
  } catch {
    return undefined
  }
}
export function remapBoard(text: string, paths: Map<string, string>) {
  let board: Board
  try {
    board = parseBoard(text)
  } catch {
    return text
  }
  let changed = false
  for (const n of board.nodes) {
    const field = n.type === 'file' ? 'file' : n.type === 'group' ? 'background' : undefined
    if (!field) continue
    const value = n[field]
    const match = typeof value === 'string' ? paths.get(cardPath(value) ?? '') : undefined
    if (match) {
      n[field] = match
      changed = true
    }
  }
  return changed ? serialise(board, text) : text
}
export function moveCard(board: Board, node: Card, dx: number, dy: number, resize = false): Board {
  const inside = (n: Card) =>
    node.type === 'group' &&
    n.x >= node.x &&
    n.y >= node.y &&
    n.x + n.width <= node.x + node.width &&
    n.y + n.height <= node.y + node.height
  const x = Math.round(dx),
    y = Math.round(dy)
  return {
    ...board,
    nodes: board.nodes.map((n) => {
      if (resize)
        return n.id === node.id
          ? { ...n, width: Math.max(80, n.width + x), height: Math.max(48, n.height + y) }
          : n
      return n.id === node.id || inside(n) ? { ...n, x: n.x + x, y: n.y + y } : n
    }),
  }
}
export function removeCard(board: Board, key: string): Board {
  return {
    ...board,
    nodes: board.nodes.filter((n) => n.id !== key),
    edges: board.edges.filter((e) => e.fromNode !== key && e.toNode !== key),
  }
}
export function connectCards(board: Board, from: string, to: string, label = ''): Board {
  if (from === to || ![from, to].every((k) => board.nodes.some((n) => n.id === k)))
    throw Error('Choose two distinct cards.')
  return { ...board, edges: [...board.edges, { id: id(), fromNode: from, toNode: to, label }] }
}
export function fitBoard(nodes: Card[], width: number, height: number): Camera {
  if (!nodes.length) return { x: width / 2, y: height / 2, k: 1 }
  const l = Math.min(...nodes.map((n) => n.x)),
    t = Math.min(...nodes.map((n) => n.y))
  const r = Math.max(...nodes.map((n) => n.x + n.width)),
    b = Math.max(...nodes.map((n) => n.y + n.height))
  const k = Math.max(0.02, Math.min(1.15, (width - 80) / (r - l), (height - 80) / (b - t)))
  return { k, x: (width - (l + r) * k) / 2, y: (height - (t + b) * k) / 2 }
}
export function zoomBoard(camera: Camera, anchor: Position, scale: number): Camera {
  const k = Math.min(3, Math.max(0.02, camera.k * scale))
  return {
    k,
    x: anchor.x - ((anchor.x - camera.x) * k) / camera.k,
    y: anchor.y - ((anchor.y - camera.y) * k) / camera.k,
  }
}
export function route(from: Card, to: Card, edge: Arrow) {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2),
    dy = to.y + to.height / 2 - (from.y + from.height / 2)
  const horizontal = Math.abs(dx) > Math.abs(dy)
  function anchor(n: Card, side: Arrow['fromSide'], factor: number) {
    const s =
      side ?? (horizontal ? (factor * dx >= 0 ? 'right' : 'left') : factor * dy >= 0 ? 'bottom' : 'top')
    const a = s === 'right' ? 1 : s === 'left' ? -1 : 0,
      b = s === 'bottom' ? 1 : s === 'top' ? -1 : 0
    const x = n.x + (n.width * (1 + a)) / 2,
      y = n.y + (n.height * (1 + b)) / 2
    const bend = Math.max(46, Math.min(260, Math.hypot(dx, dy) * 0.24))
    return { x, y, m: x + bend * a, n: y + bend * b }
  }
  const p = anchor(from, edge.fromSide, 1),
    q = anchor(to, edge.toSide, -1)
  return {
    d: `M${p.x} ${p.y} C${p.m} ${p.n} ${q.m} ${q.n} ${q.x} ${q.y}`,
    x: (p.x + 3 * p.m + 3 * q.m + q.x) / 8,
    y: (p.y + 3 * p.n + 3 * q.n + q.y) / 8,
  }
}
