import { benchmarkVault } from './fixtures.ts'
import { Projector } from '../search/project.ts'
const round = (t: number) => Math.round(t * 100) / 100
function series(values: number[]) {
  values = values.slice().sort((a, b) => a - b)
  return [
    round(values[Math.floor(values.length / 2)]),
    round(values[Math.ceil(0.95 * values.length) - 1]),
  ]
}
export function projectionBenchmark(count: number) {
  const files = benchmarkVault(count)
  const p = new Projector()
  let now = performance.now()
  const req = {
    version: 1,
    changed: files,
    removed: [],
    focus: files[12].id,
    tasks: false,
    details: true,
  }
  const first = p.run(req)
  const init = round(performance.now() - now)
  if (first.tags.length !== 37 || !first.summary.revision) throw Error('Invalid initial projection')
  const edits = [],
    queries = [],
    focus = []
  for (let i = 0; i < 17; i++) {
    const item = files[12 + i]
    const replacement = { ...item, rev: 'rev' + i, text: item.text + '\nupdate' + i }
    now = performance.now()
    const edit = p.run({ ...req, focus: item.id, changed: [replacement] })
    if (i > 1) edits.push(performance.now() - now)
    if (
      edit.summary.revision !== replacement.rev ||
      !edit.summary.incoming.length ||
      !edit.summary.related.length
    )
      throw Error('edit')
    now = performance.now()
    const find = p.run({ ...req, focus: item.id, changed: [], query: 'update' + i })
    if (i > 1) queries.push(performance.now() - now)
    if (find.hits[0]?.id !== item.id) throw Error('query')
    now = performance.now()
    const opened = p.run({ ...req, focus: files[144 + i].id, changed: [] })
    if (i > 1) focus.push(performance.now() - now)
    if (opened.tags.length !== 37 || opened.summary.id !== files[144 + i].id) throw Error('focus')
  }
  return { count, init, edit: series(edits), query: series(queries), focus: series(focus) }
}
