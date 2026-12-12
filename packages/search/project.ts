import { SearchIndex } from './index.ts'
import { layout, type Network } from '../graph/index.ts'
import { fold, title } from '../security/paths.ts'
import type { Reference, Analysis, Entry, GraphOptions, Hit, Task } from '../types/index.ts'

export type Summary = {
  id: string
  revision?: string
  analysis?: Analysis
  incoming: string[]
  outgoing: string[]
  related: string[]
  mentions: string[]
  missing: { target: string; options: string[]; ref: Reference }[]
}
export type Projection = {
  summary: Summary
  tags: string[]
  tasks: (Task & { id: string })[]
  hits: Hit[]
  graph?: Network
  error?: string
}
export interface Request {
  version: number
  reset?: boolean
  changed: Entry[]
  removed: string[]
  focus: string
  query?: string
  graph?: GraphOptions
  tasks: boolean
  details: boolean
}
export class Projector {
  index = new SearchIndex()
  run(r: Request): Projection {
    if (r.reset) this.index = new SearchIndex()
    this.index.update(r.changed, r.removed)
    const { focus: id } = r,
      l = this.index.links,
      f = l.entries.get(id),
      analysis = l.analyses.get(id)
    const tags = new Set<string>(),
      tasks: Projection['tasks'] = [],
      mentions: string[] = []
    const names = f ? [title(f.path), ...(analysis?.aliases ?? [])].map(fold) : []
    for (const [key, a] of l.analyses) {
      for (const t of a.tags) tags.add(t)
      if (r.tasks) for (const task of a.tasks) tasks.push({ ...task, id: key })
      if (
        r.details &&
        id !== key &&
        names.length &&
        mentions.length < 30 &&
        !l.incoming.get(id)?.has(key)
      ) {
        const body = fold(l.entries.get(key)!.text)
        if (names.some((n) => n && body.includes(n))) mentions.push(key)
      }
    }
    const summary: Summary = {
      id,
      revision: f?.rev,
      analysis,
      incoming: [...(l.incoming.get(id) ?? [])],
      outgoing: [...(l.outgoing.get(id) ?? [])],
      missing: f
        ? (l.unresolved.get(id) ?? []).map((ref) => ({
            target: ref.target,
            ref,
            options: l.resolve(f, ref).map((e) => e.id),
          }))
        : [],
      mentions,
      related: r.details ? l.related(id).map((n) => n.id) : [],
    }
    const result: Projection = { summary, tags: [...tags].sort(), tasks, hits: [] }
    try {
      if (r.query !== undefined) result.hits = this.index.find(r.query)
      if (r.graph) result.graph = layout(this.index, id, r.graph)
    } catch (e) {
      result.error = String(e)
    }
    return result
  }
}
