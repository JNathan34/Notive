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
  query?: string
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
  private saved?: { details: boolean; summary: Summary; tags: string[] }
  run(r: Request): Projection {
    if (r.reset) this.index = new SearchIndex()
    if (r.reset || r.changed.length || r.removed.length) {
      this.saved = undefined
      this.index.update(r.changed, r.removed)
    }
    const { focus: id } = r,
      l = this.index.links,
      f = l.entries.get(id),
      analysis = l.analyses.get(id)
    const tasks: Projection['tasks'] = []
    if (r.tasks)
      for (const key of l.taskSources)
        for (const task of l.analyses.get(key)!.tasks) tasks.push({ ...task, id: key })
    const names = f ? [title(f.path), ...(analysis?.aliases ?? [])].map(fold) : []
    const current =
      this.saved?.summary.id === id && this.saved.details === r.details ? this.saved : undefined
    const summary: Summary = current?.summary ?? {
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
      mentions: r.details ? this.index.mentions(id, names) : [],
      related: r.details ? l.related(id).map((n) => n.id) : [],
    }
    const tags = this.saved?.tags ?? [...l.tagMembers.keys()].sort()
    this.saved = { details: r.details, summary, tags }
    const result: Projection = { summary, tags, tasks, hits: [], query: r.query }
    try {
      if (r.query !== undefined) result.hits = this.index.find(r.query)
      if (r.graph) result.graph = layout(this.index, id, r.graph)
    } catch (e) {
      result.error = String(e)
    }
    return result
  }
}
