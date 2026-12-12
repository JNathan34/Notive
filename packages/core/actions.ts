import type { Entry, Task, Reference } from '../types/index.ts'
import { dateKey } from './templates.ts'
import { ending } from './bytes.ts'
import { fold, leaf, resolveRelative, stem, title } from '../security/paths.ts'
import { aliasesOf } from './markdown.ts'

export function toggleTask(text: string, item: Task) {
  const { from, done, repeat, due } = item
  const lineEnd = text.indexOf('\n', from)
  const label = text.slice(from + 3, lineEnd < 0 ? text.length : lineEnd).trim()
  if (
    label !== item.label ||
    !/^\[[ xX]\]$/.test(text.slice(from, from + 3)) ||
    done !== (text[from + 1] !== ' ')
  )
    throw Error('Task has changed. Reopen its note before trying again.')
  let out = text.slice(0, from + 1) + (done ? ' ' : 'x') + text.slice(from + 2)
  if (!done && repeat && due) {
    const d = new Date(due + 'T12:00:00')
    if (!Number.isFinite(d.getTime()) || dateKey(d) !== due)
      throw Error('Correct the date before scheduling the next task.')
    if (repeat === 'monthly') {
      const day = d.getDate()
      d.setDate(1)
      d.setMonth(d.getMonth() + 1)
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
    } else d.setDate(d.getDate() + (repeat === 'weekly' ? 7 : 1))
    let end = lineEnd
    if (end < 0) end = text.length
    if (text[end - 1] === '\r') end--
    const line = text
      .slice(text.lastIndexOf('\n', from) + 1, end)
      .replace(/(📅\s*|@due\()\d{4}-\d\d-\d\d/u, (_, prefix: string) => prefix + dateKey(d))
    const next = text
      .slice(lineEnd + 1)
      .split('\n', 1)[0]
      .replace(/\r$/, '')
    if (lineEnd < 0 || next !== line) out = out.slice(0, end) + ending(text) + line + out.slice(end)
  }
  return out
}
const namesByEntry = new WeakMap<Entry, string[]>()
function namesOf(file: Entry) {
  let keys = namesByEntry.get(file)
  if (!keys) {
    const alt = file.kind === 'note' ? aliasesOf(file.text) : []
    keys = [...new Set([title(file.path), leaf(file.path), ...alt].map(fold))]
    namesByEntry.set(file, keys)
  }
  return keys
}
export function linkResolver(files: Entry[]) {
  let resolve: ReturnType<typeof lookup> | undefined
  return (source: Entry, ref: Reference) => (resolve ??= lookup(files))(source, ref)
}
function lookup(files: Entry[]) {
  const paths = new Map<string, Entry>(),
    names = new Map<string, Entry[]>()
  for (const f of files) {
    if (f.deleted || f.kind === 'folder') continue
    paths.set(fold(f.path), f)
    for (const k of namesOf(f)) {
      const items = names.get(k) ?? []
      items.push(f)
      names.set(k, items)
    }
  }
  const exact = (path?: string) =>
    path
      ? [
          ...new Set(
            [paths.get(fold(path)), paths.get(fold(path + '.md'))].filter((e): e is Entry => !!e),
          ),
        ]
      : []
  return (source: Entry, r: Reference) => {
    if (!r.target) return [source]
    const local = exact(resolveRelative(source.path, r.target))
    if (!r.wiki) return local
    if (r.target.includes('/')) {
      const root = exact(r.target.replace(/^\//, ''))
      return root.length ? root : local
    }
    const candidates = names.get(fold(r.target)) ?? []
    return candidates.length > 1 && local.length ? local : candidates
  }
}
export function wikiPath(target: string) {
  return stem(target.replace(/^\//, ''))
}
