import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { liveQuery } from 'dexie'
import { db, StaleWrite, type VaultSnapshot } from '../../packages/storage/db.ts'
import { errorText, isStorageFull } from '../../packages/core/bytes.ts'
import { projectionChanges } from '../../packages/search/feed.ts'
import type { Projection, Request } from '../../packages/search/project.ts'
import type { Entry, GraphOptions } from '../../packages/types/index.ts'
import ProjectionWorker from './projection.worker.ts?worker&inline'

export function useData<T>(query: () => Promise<T>, deps: unknown[], report: (s: string) => void) {
  const [result, setResult] = useState<{ key: string; value: T }>()
  const key = JSON.stringify(deps)
  useEffect(() => {
    const sub = liveQuery(query).subscribe({
      next: (value) => setResult({ key, value }),
      error: (e) => report(errorText(e)),
    })
    return () => sub.unsubscribe()
  }, [key])
  return result?.key === key ? result.value : undefined
}

export function useFiles(vault: string, report: (s: string) => void) {
  const [snapshot, set] = useState<VaultSnapshot>()
  useEffect(() => {
    let prior: VaultSnapshot | undefined
    const sub = liveQuery(() => db.snapshot(vault, prior)).subscribe({
      next: (value) => {
        prior = value
        set(value)
      },
      error: (e) => report(errorText(e)),
    })
    return () => sub.unsubscribe()
  }, [vault])
  return snapshot?.vault === vault ? snapshot : undefined
}
type Draft = {
  base: Entry
  value: string
  saving: boolean
  failed?: string
  settled?: Entry
  recover?: string
}
export class Drafts {
  map = new Map<string, Draft>()
  listeners = new Set<() => void>()
  version = 0
  running = new Map<string, Promise<void>>()
  notify = () => {
    this.version++
    for (const fn of this.listeners) fn()
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.version
  edit(file: Entry, value: string) {
    const d = this.map.get(file.id) ?? { base: file, value, saving: false }
    d.value = value
    d.settled = undefined
    d.failed = undefined
    this.map.set(file.id, d)
    if (!d.saving) this.run(file.id, d)
    this.notify()
  }
  private run(key: string, d: Draft) {
    d.saving = true
    const flush = async () => {
      try {
        while (d.value !== d.base.text) {
          const text = d.value
          try {
            d.base = await db.edit(d.base, text)
          } catch (e) {
            if (!(e instanceof StaleWrite)) throw e
            const file = await db.preserveDraft(d.base, text)
            d.recover = file.path
            d.base = file
          }
        }
        d.settled = d.base
      } catch (e) {
        d.failed = isStorageFull(e)
          ? 'Storage is full. Save a copy before closing. Free space and retry.'
          : errorText(e)
      } finally {
        d.saving = false
        this.running.delete(key)
        this.notify()
      }
    }
    this.running.set(key, Promise.resolve().then(flush))
  }
  async flush() {
    while (this.running.size) await Promise.all(this.running.values())
    if (this.failed) throw Error(this.failed[1].failed)
  }
  get failed() {
    return [...this.map].find(([, d]) => d.failed)
  }
  get busy() {
    return this.running.size > 0
  }
  retry() {
    for (const [key, d] of this.map)
      if (d.failed && !d.saving) {
        d.failed = undefined
        this.run(key, d)
      }
    this.notify()
  }
}
export function useDrafts(records: VaultSnapshot, message: (s: string) => void) {
  const [drafts] = useState(() => new Drafts())
  const version = useSyncExternalStore(drafts.subscribe, drafts.snapshot)
  useEffect(() => {
    for (const [key, d] of drafts.map) {
      if (!d.settled) continue
      const entry = records.files[records.positions.get(d.settled.id) ?? -1]
      if (entry && (entry.rev === d.settled.rev || entry.edited > d.settled.edited)) {
        if (d.recover)
          message('Another window changed this note. Your edits were saved in ' + d.recover)
        drafts.map.delete(key)
        drafts.notify()
      }
    }
  }, [records, version])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (drafts.failed || drafts.busy) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [drafts])
  return drafts
}
export function useProjection(
  records: VaultSnapshot,
  focus: string,
  query: string | undefined,
  graph: GraphOptions | undefined,
  tasks: boolean,
  details: boolean,
  report: (s: string) => void,
) {
  const worker = useRef<Worker | null>(null)
  const sent = useRef<VaultSnapshot | undefined>(undefined),
    version = useRef(0)
  const [result, set] = useState<Projection>()
  useEffect(() => {
    const w = (worker.current = new ProjectionWorker())
    sent.current = undefined
    w.onmessage = (e) => {
      if (e.data.error) sent.current = undefined
      if (e.data.version !== version.current) return
      if (e.data.error) report(e.data.error)
      else set(e.data.value)
    }
    w.onerror = (e) => report(e.message || 'Could not start the search index. Reload the app.')
    return () => w.terminate()
  }, [])
  useEffect(() => {
    const id = ++version.current
    const timer = setTimeout(
      () => {
        const w = worker.current
        if (!w) return
        const req: Request = {
          version: id,
          focus,
          ...projectionChanges(records, sent.current),
          query,
          graph,
          tasks,
          details,
        }
        w.postMessage(req)
        sent.current = records
      },
      query === undefined ? 60 : 95,
    )
    return () => clearTimeout(timer)
  }, [records, focus, query, graph, tasks, details])
  return result
}
const compactLayout = '(max-width: 760px), (max-width: 960px) and (max-height: 480px)'
export function useSmall() {
  const [small, set] = useState(() => matchMedia(compactLayout).matches)
  useEffect(() => {
    const m = matchMedia(compactLayout),
      on = () => set(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return small
}
export function usePreference<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* User preferences can remain in memory. */
    }
  }, [key, value])
  return [value, set] as const
}
