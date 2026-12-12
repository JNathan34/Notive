import { benchmarkVault } from './fixtures.ts'
import { SearchIndex } from '../search/index.ts'
import { defaults, layout } from '../graph/index.ts'
import { fitGraph, paint, hitIndex } from '../graph/paint.ts'
import { planSync } from '../sync/plan.ts'
import { Library } from '../storage/db.ts'
import { id, bytes } from '../core/bytes.ts'
import type { Ancestor } from '../types/index.ts'

const ms = (start: number) => Math.round((performance.now() - start) * 10) / 10
const quantile = (samples: number[], q: number) =>
  [...samples].sort((a, b) => a - b)[Math.ceil(q * samples.length) - 1]
export async function benchmark(
  count: number,
  store: boolean,
  memory: () => number | undefined = () => undefined,
) {
  const memoryBefore = memory()
  let start = performance.now()
  let files = benchmarkVault(count)
  const generate = ms(start)
  let importTime: number | undefined, reopen: number | undefined
  if (store) {
    const db = new Library('folio-benchmark-' + id())
    try {
      start = performance.now()
      const vault = await db.createVault(
        'Benchmark',
        files.map((f) => ({ file: f })),
      )
      importTime = ms(start)
      db.close()
      start = performance.now()
      await db.open()
      files = (await db.entries(vault.id)).filter((f) => f.kind === 'note')
      reopen = ms(start)
    } finally {
      await db.delete()
    }
  }
  if (files.length !== count) throw Error('Benchmark fixture failed to persist.')
  start = performance.now()
  const index = new SearchIndex(files)
  const buildIndex = ms(start)
  const search: number[] = []
  for (let i = 0; i < 15; i++) {
    const value = 'needle' + (count - 1 - i)
    start = performance.now()
    const hits = index.find(value)
    search.push(ms(start))
    if (!hits.length) throw Error('Missing benchmark match.')
  }
  start = performance.now()
  const network = layout(index, files[0].id, defaults)
  const graphLayout = ms(start)
  if (network.nodes.length !== count || network.edges.length !== count * 2)
    throw Error('Benchmark links missing.')
  start = performance.now()
  const hit = hitIndex(network.nodes)
  const camera = fitGraph(network.nodes, 1200, 720)
  for (let i = 0; i < 1000; i++) hit({ x: i % 1200, y: (i * 3) % 720 }, camera)
  const lookup = ms(start)
  let firstFrame: number | undefined
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(1200, 720)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      start = performance.now()
      paint(
        ctx,
        network,
        camera,
        1200,
        720,
        defaults,
        { ink: '#17202a', background: '#fffffa', accent: '#166044', colours: new Map() },
        files[0].id,
      )
      ctx.getImageData(0, 0, 1, 1)
      firstFrame = ms(start)
    }
  }
  const bases: Ancestor[] = files.map((f) => ({
    id: f.id,
    vault: f.vault,
    text: f.text,
    hash: '0'.repeat(64),
    remote: { id: f.id, rev: f.rev, path: f.path, size: bytes(f.text).length, modified: f.edited },
  }))
  const dirty = new Set([files[0].id])
  start = performance.now()
  const plan = await planSync(files, bases, dirty, {
    complete: true,
    removed: [],
    files: bases.map((b) => b.remote),
  })
  const syncPlan = ms(start)
  if (plan.jobs.length !== 1) throw Error('Unexpected job count.')
  const memoryAfter = memory()
  return {
    count,
    generate,
    importTime,
    reopen,
    buildIndex,
    search50: quantile(search, 0.5),
    search95: quantile(search, 0.95),
    graphLayout,
    firstFrame,
    lookup,
    syncPlan,
    memoryBefore,
    memoryAfter,
  }
}

export async function refreshBenchmark(count: number, samples = 9) {
  const db = new Library('folio-refresh-' + id())
  try {
    const notes = benchmarkVault(count)
    const v = await db.createVault(
      'Refresh',
      notes.map((f) => ({ file: f })),
    )
    let previous = await db.snapshot(v.id)
    let file = previous.files.find((f) => f.kind === 'note')!
    const read: number[] = [],
      patch: number[] = [],
      commit: number[] = []
    for (let i = 0; i < samples + 1; i++) {
      let start = performance.now()
      file = await db.edit(file, file.text + 'x')
      const write = ms(start)
      const full = async () => {
        start = performance.now()
        const entries = await db.entries(v.id)
        if (i) read.push(ms(start))
        if (!entries.some((e) => e.id === file.id && e.rev === file.rev))
          throw Error('Missing revision.')
      }
      const changed = async () => {
        start = performance.now()
        const next = await db.snapshot(v.id, previous)
        if (i) patch.push(ms(start))
        if (
          next.files[next.positions.get(file.id)!].rev !== file.rev ||
          next.positions !== previous.positions
        )
          throw Error('Incremental snapshot was inconsistent.')
        previous = next
      }
      if (i) commit.push(write)
      if (i % 2) {
        await full()
        await changed()
      } else {
        await changed()
        await full()
      }
    }
    return {
      count,
      samples,
      commit50: quantile(commit, 0.5),
      read50: quantile(read, 0.5),
      patch50: quantile(patch, 0.5),
      commitMax: Math.max(...commit),
      readMax: Math.max(...read),
      patchMax: Math.max(...patch),
    }
  } finally {
    await db.delete()
  }
}
