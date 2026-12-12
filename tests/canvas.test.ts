import 'fake-indexeddb/auto'
import { it, expect } from 'vitest'
import {
  connectCards,
  externalURL,
  fitBoard,
  moveCard,
  parseBoard,
  remapBoard,
  removeCard,
  route,
  serialise,
  zoomBoard,
  type Board,
} from '../packages/core/canvas.ts'
import { LabelSpace } from '../packages/graph/paint.ts'
import { Library } from '../packages/storage/db.ts'

const sample: Board = {
  nodes: [
    { type: 'group', id: 'g', x: -20, y: 0, width: 410, height: 310, label: 'Project', color: '3' },
    {
      id: 'a',
      type: 'file',
      file: 'Lab/Plans.md',
      x: 0,
      y: 40,
      width: 200,
      height: 90,
      extras: { zoom: 3 },
    },
    { id: 'b', type: 'text', text: 'Sample', x: 500, y: 10, width: 170, height: 100 },
  ],
  edges: [],
  viewport: { x: -1 },
}
it('retains fields, BOM and line endings and never repairs unknown canvas types by dropping data', () => {
  const text = serialise(sample, '\uFEFF{\r\n}')
  expect(text.startsWith('\uFEFF{\r\n')).toBe(true)
  expect(parseBoard(text)).toEqual(sample)
  const invalid = '{"nodes":[{"type":"custom"}]}'
  expect(() => parseBoard(invalid)).toThrow()
  expect(remapBoard(invalid, new Map())).toBe(invalid)
  expect(() => parseBoard('{"__proto__":{}}')).toThrow()
  expect(() => parseBoard('{"edges":[{"id":"0","fromNode":"q","toNode":"z"}]}')).toThrow()
  expect(externalURL('javascript:alert(1)')).toBeUndefined()
  expect(externalURL('file:///tmp')).toBeUndefined()
  expect(externalURL('https://example.com')).toBe('https://example.com/')
})
it('moves a group and its contained cards, resizes and removes only attached connectors', () => {
  const connected = connectCards(sample, 'a', 'b', 'Related')
  const moved = moveCard(connected, connected.nodes[0], 10, 13)
  expect(moved.nodes.map((n) => n.x)).toEqual([-10, 10, 500])
  expect(moved.nodes[1].y).toBe(53)
  expect(moveCard(moved, moved.nodes[1], 50, 30, true).nodes[1].width).toBe(250)
  expect(route(moved.nodes[1], moved.nodes[2], moved.edges[0]).d).toContain('M210')
  expect(removeCard(moved, 'g').edges).toHaveLength(1)
  expect(removeCard(moved, 'a').edges).toHaveLength(0)
  expect(() => connectCards(sample, 'a', 'a')).toThrow()
  expect(sample.nodes[1].x).toBe(0)
  const camera = fitBoard(moved.nodes, 900, 800)
  const after = zoomBoard(camera, { x: camera.x, y: camera.y }, 1.2)
  expect(after.x).toBe(camera.x)
  expect(after.k).toBeGreaterThan(camera.k)
})
it('updates canvas file cards in the same vault transaction as a move', async () => {
  const db = new Library('cv-' + crypto.randomUUID())
  try {
    const vault = await db.createVault('Canvas')
    const f = await db.create(vault.id, 'Lab/Plans')
    const canvas = await db.create(vault.id, 'Plans.canvas', 'canvas', serialise(sample))
    await db.move(vault.id, new Map([[f.id, 'Work/Roadmap.md']]))
    const next = await db.files.get(canvas.id)
    const parsed = parseBoard(next!.text)
    expect(parsed.nodes[1].file).toBe('Work/Roadmap.md')
    expect(parsed.nodes[1].extras).toEqual({ zoom: 3 })
    expect(parsed.viewport).toEqual({ x: -1 })
    expect(await db.history.where('file').equals(canvas.id).count()).toBe(1)
  } finally {
    await db.delete()
  }
})
it('rejects overlapping graph labels across cell boundaries', () => {
  const space = new LabelSpace(1300)
  space.reserve({ left: 19, top: 20, right: 158, bottom: 47 })
  expect(space.collides({ left: 144, top: 46, right: 214, bottom: 66 })).toBe(true)
  expect(space.collides({ left: 144, top: 50, right: 214, bottom: 66 })).toBe(false)
})
