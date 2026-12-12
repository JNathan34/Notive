import { parser, GFM } from '@lezer/markdown'
import { isMap, parseDocument } from 'yaml'
import type { Analysis, Entry, Reference, Task } from '../types/index.ts'
import { fold, stem, title, leaf, resolveRelative, relativeTo } from '../security/paths.ts'
import { ending } from './bytes.ts'

const md = parser.configure(GFM)
const list = (x: unknown): string[] =>
  Array.isArray(x)
    ? x.filter((s): s is string => typeof s === 'string')
    : typeof x === 'string'
      ? [x]
      : []
function header(text: string) {
  if (!text.startsWith('---') && !text.startsWith('\uFEFF---')) return { end: 0, raw: '' }
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(text)
  return match?.index === 0 ? { end: match[0].length, raw: match[1] } : { end: 0, raw: '' }
}
export function contentOf(text: string) {
  return text.slice(header(text).end)
}
function readYaml(raw: string) {
  if (raw.length > 65536) throw Error('Properties exceed 64 KiB.')
  const doc = parseDocument(raw, { schema: 'core', strict: true, logLevel: 'silent' })
  if (doc.errors.length || doc.warnings.length || (doc.contents && !isMap(doc.contents)))
    throw Error('Cannot safely interpret these YAML properties.')
  const data: Record<string, unknown> = doc.toJS({ maxAliasCount: 10 }) ?? {}
  // Do not propagate cyclic aliases or exponential expansions to React, search or MCP.
  let budget = 16384
  const seen = new WeakSet<object>()
  const inspect = (value: unknown, depth: number) => {
    if (--budget < 0 || depth > 32) throw Error('Properties exceed the supported complexity.')
    if (value === null || typeof value !== 'object') return
    if (seen.has(value)) throw Error('Cyclic properties require a manual edit.')
    seen.add(value)
    for (const child of Object.values(value)) inspect(child, depth + 1)
    seen.delete(value)
  }
  inspect(data, 0)
  return { doc, data }
}
export function aliasesOf(text: string) {
  const { raw } = header(text)
  if (!raw) return []
  try {
    const { data } = readYaml(raw)
    return list(data.aliases ?? data.alias)
  } catch {
    return []
  }
}
export function setProperties(
  text: string,
  patch: Record<string, string | number | boolean | string[] | null>,
) {
  const { raw, end } = header(text)
  if (!end && /^\uFEFF?---[ \t]*\r?\n/.test(text))
    throw Error('Fix the opening YAML block before editing properties.')
  const { doc } = readYaml(raw)
  for (const [k, v] of Object.entries(patch)) {
    if (!/^[\p{L}\p{N}_ -]{1,96}$/u.test(k) || ['__proto__', 'prototype', 'constructor'].includes(k))
      throw Error('Invalid property name.')
    if (v === null) doc.delete(k)
    else doc.set(k, v)
  }
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '',
    nl = ending(text)
  const written = String(doc).replace(/\r?\n/g, nl)
  readYaml(written)
  return bom + '---' + nl + written + '---' + nl + text.slice(end || bom.length)
}
export function reference(raw: string, wiki = true, embed = false, offset = 0): Reference | undefined {
  const [dest, ...label] = wiki ? raw.split('|') : [raw]
  const i = dest.indexOf('#'),
    base = (i < 0 ? dest : dest.slice(0, i)).trim()
  let target = base
  if (!wiki) {
    try {
      target = decodeURIComponent(base)
    } catch {
      return
    }
  }
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target) || (!target && i < 0)) return
  const from = offset + dest.indexOf(base)
  return {
    target,
    fragment: i < 0 ? '' : dest.slice(i + 1),
    wiki,
    embed,
    label: label.join('|') || undefined,
    from,
    to: from + base.length,
  }
}
export function taskOf(label: string, done: boolean, from: number): Task {
  return {
    from,
    done,
    label,
    due: /(?:📅\s*|@due\()(\d{4}-\d\d-\d\d)/u.exec(label)?.[1],
    priority: /@priority\((high|medium|low)\)/i.exec(label)?.[1].toLowerCase(),
    repeat: /@repeat\((daily|weekly|monthly)\)/i.exec(label)?.[1].toLowerCase(),
  }
}
export function analyse(text: string): Analysis {
  const { raw, end } = header(text)
  const r: Analysis = { links: [], tags: [], headings: [], aliases: [], tasks: [], properties: {} }
  if (raw)
    try {
      r.properties = readYaml(raw).data
      r.aliases = list(r.properties.aliases ?? r.properties.alias)
      r.tags = list(r.properties.tags ?? r.properties.tag)
        .flatMap((t) => t.split(/[,\s]+/))
        .map((s) => s.replace(/^#/, ''))
        .filter(Boolean)
    } catch {
      r.warning = 'Unrecognised properties. The original YAML is preserved.'
    }
  const input = text.slice(end),
    skip: [number, number][] = []
  md.parse(input).iterate({
    enter(n) {
      const { name, from, to } = n
      if (
        [
          'FencedCode',
          'CodeBlock',
          'InlineCode',
          'HTMLBlock',
          'HTMLTag',
          'CommentBlock',
          'Escape',
          'Autolink',
          'LinkReference',
        ].includes(name)
      ) {
        skip.push([from, to])
        return false
      }
      if (name === 'URL') {
        skip.push([from, to])
        const raw = input.slice(from, to)
        const ref = reference(raw, false, n.node.parent?.name === 'Image', end + from)
        if (ref) r.links.push(ref)
      }
      if (/^ATXHeading|^SetextHeading/.test(name)) {
        const label = input
          .slice(from, to)
          .split(/\r?\n/)[0]
          .replace(/^#{1,6}\s*/, '')
          .replace(/\s+#+\s*$/, '')
          .trim()
        r.headings.push({ title: label, level: Number(name.at(-1)), from: end + from, to: end + to })
      }
      if (name === 'TaskMarker') {
        const line = input
          .slice(to, input.indexOf('\n', to) === -1 ? input.length : input.indexOf('\n', to))
          .trim()
        r.tasks.push(taskOf(line, input[from + 1] !== ' ', end + from))
      }
    },
  })
  let cursor = 0
  for (const m of input.matchAll(
    /(!?)\[\[([^\]\n\r]{1,2048})\]\]|(?<![\p{L}\p{N}_/#])#([\p{L}\p{N}_/-]+)/gu,
  )) {
    while (cursor < skip.length && skip[cursor][1] <= m.index) cursor++
    if (skip[cursor] && skip[cursor][0] < m.index + m[0].length) continue
    if (m[3]) {
      r.tags.push(m[3])
      continue
    }
    const ref = reference(m[2], true, !!m[1], end + m.index + m[1].length + 2)
    if (ref) r.links.push(ref)
  }
  r.links.sort((a, b) => a.from - b.from)
  r.tags = [...new Set(r.tags)]
  return r
}

export class LinkIndex {
  entries = new Map<string, Entry>()
  analyses = new Map<string, Analysis>()
  paths = new Map<string, string>()
  names = new Map<string, Set<string>>()
  sources = new Map<string, Set<string>>()
  tagMembers = new Map<string, Set<string>>()
  taskSources = new Set<string>()
  outgoing = new Map<string, Set<string>>()
  incoming = new Map<string, Set<string>>()
  unresolved = new Map<string, Reference[]>()
  constructor(entries: Entry[] = []) {
    this.update(entries)
  }
  private namesOf(f: Entry, a: Analysis) {
    return [...new Set([leaf(f.path), title(f.path), ...a.aliases].map(fold))]
  }
  private removeEdges(id: string) {
    for (const target of this.outgoing.get(id) ?? []) remove(this.incoming, target, id)
    this.outgoing.delete(id)
    this.unresolved.delete(id)
  }
  update(changed: Entry[], removed: string[] = []) {
    const dirty = new Set<string>(),
      keys = new Set<string>()
    const retained = new Set<string>(),
      parsed = new Map<string, Analysis>()
    for (const f of changed) {
      if (f.deleted || f.kind === 'folder') continue
      const a = analyse(f.kind === 'note' ? f.text : '')
      parsed.set(f.id, a)
      const old = this.entries.get(f.id),
        before = this.analyses.get(f.id)
      if (
        old?.path === f.path &&
        before &&
        before.aliases.length === a.aliases.length &&
        before.aliases.every((x, i) => x === a.aliases[i])
      )
        retained.add(f.id)
    }
    for (const id of [...removed, ...changed.map((f) => f.id)]) {
      const old = this.entries.get(id),
        a = this.analyses.get(id)
      if (!old || !a) continue
      this.removeEdges(id)
      if (!retained.has(id)) {
        this.paths.delete(fold(old.path))
        for (const name of this.namesOf(old, a)) {
          remove(this.names, name, id)
          keys.add(name)
        }
      }
      for (const l of a.links) remove(this.sources, fold(leaf(l.target)), id)
      for (const tag of a.tags) remove(this.tagMembers, tag, id)
      this.taskSources.delete(id)
      this.entries.delete(id)
      this.analyses.delete(id)
    }
    for (const f of changed) {
      if (f.deleted || f.kind === 'folder') continue
      const a = parsed.get(f.id)!
      this.entries.set(f.id, f)
      this.analyses.set(f.id, a)
      for (const tag of a.tags) add(this.tagMembers, tag, f.id)
      if (a.tasks.length) this.taskSources.add(f.id)
      if (!retained.has(f.id)) {
        this.paths.set(fold(f.path), f.id)
        for (const name of this.namesOf(f, a)) {
          add(this.names, name, f.id)
          keys.add(name)
        }
      }
      for (const ref of a.links) add(this.sources, fold(leaf(ref.target)), f.id)
      dirty.add(f.id)
    }
    for (const k of keys) for (const id of this.sources.get(k) ?? []) dirty.add(id)
    for (const id of dirty) {
      const f = this.entries.get(id)
      if (!f) continue
      this.removeEdges(id)
      const missing: Reference[] = []
      for (const ref of this.analyses.get(id)?.links ?? []) {
        const matches = this.resolve(f, ref)
        if (matches.length === 1) {
          add(this.outgoing, id, matches[0].id)
          add(this.incoming, matches[0].id, id)
        } else missing.push(ref)
      }
      if (missing.length) this.unresolved.set(id, missing)
    }
    return dirty
  }
  resolve(source: Entry, r: Reference): Entry[] {
    if (!r.target) return [source]
    const path = r.target
    const find = (p?: string) => {
      if (!p) return []
      const full = this.paths.get(fold(p)),
        md = this.paths.get(fold(p + '.md'))
      return [...new Set([full, md].filter((id): id is string => !!id))].map((id) =>
        this.entries.get(id)!,
      )
    }
    const rel = resolveRelative(source.path, path)
    if (!r.wiki) return find(rel)
    if (path.includes('/')) {
      const root = find(path.replace(/^\//, ''))
      return root.length ? root : find(rel)
    }
    const byName = [...(this.names.get(fold(path)) ?? [])].map((id) => this.entries.get(id)!)
    if (byName.length <= 1) return byName
    const same = find(rel)
    return same.length ? same : byName
  }
  related(id: string) {
    // Walk the two inverted indexes. A note has one vote per shared tag
    // and two per shared destination, regardless of repeated links.
    const scores = new Map<string, number>()
    const addVotes = (members: Set<string> | undefined, amount: number) => {
      for (const key of members ?? []) if (key !== id) scores.set(key, (scores.get(key) ?? 0) + amount)
    }
    for (const tag of this.analyses.get(id)?.tags ?? []) addVotes(this.tagMembers.get(tag), 1)
    for (const to of this.outgoing.get(id) ?? []) addVotes(this.incoming.get(to), 2)
    return Array.from(scores, ([id, score]) => ({ id, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
  }
}
function remove(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key)
  if (set?.delete(value) && !set.size) map.delete(key)
}
function add(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key) ?? new Set<string>()
  set.add(value)
  map.set(key, set)
}
export function encodedPath(source: string, target: string) {
  return relativeTo(source, target)
    .split('/')
    .map((s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29'))
    .join('/')
}
export function repairedText(source: Entry, ref: Reference, target: Entry) {
  if (
    source.vault !== target.vault ||
    source.deleted ||
    target.deleted ||
    target.kind === 'folder' ||
    source.kind !== 'note'
  )
    throw Error('Choose an available file in this vault.')
  const same = analyse(source.text).links.find(
    (r) =>
      r.from === ref.from &&
      r.to === ref.to &&
      r.target === ref.target &&
      r.fragment === ref.fragment &&
      r.wiki === ref.wiki &&
      r.embed === ref.embed,
  )
  if (!same || !ref.target) throw Error('That reference changed. Open the link panel again.')
  if (ref.wiki && /[\[\]#|]/.test(target.path))
    throw Error('This filename needs an ordinary Markdown link. Edit it in Source mode.')
  const replacement = ref.wiki ? '/' + target.path : encodedPath(source.path, target.path)
  const text = source.text.slice(0, ref.from) + replacement + source.text.slice(ref.to)
  const check = analyse(text).links.find((r) => r.from === ref.from)
  if (
    !check ||
    check.fragment !== ref.fragment ||
    check.embed !== ref.embed ||
    check.wiki !== ref.wiki ||
    (check.wiki ? check.target.slice(1) : resolveRelative(source.path, check.target)) !== target.path
  )
    throw Error('This reference needs a manual edit. Your note is unchanged.')
  return text
}
export function rewrites(index: LinkIndex, moved: Map<string, string>) {
  const updates = new Map<string, string>()
  for (const [id, source] of index.entries) {
    if (source.kind !== 'note') continue
    let text = source.text
    for (const ref of [...(index.analyses.get(id)?.links ?? [])].reverse()) {
      if (!ref.target) continue
      const matches = index.resolve(source, ref)
      if (matches.length !== 1) continue
      const target = matches[0]
      if (!moved.has(target.id) && !moved.has(id)) continue
      const to = moved.get(target.id) ?? target.path
      let out = ref.wiki
        ? /\.md$/i.test(ref.target)
          ? to
          : stem(to)
        : encodedPath(moved.get(id) ?? source.path, to)
      if (ref.wiki && /[\[\]#|]/.test(out)) continue
      if (ref.wiki && !out.includes('/')) out = '/' + out
      if (ref.wiki && !moved.has(target.id) && !ref.target.includes('/')) continue
      text = text.slice(0, ref.from) + out + text.slice(ref.to)
    }
    if (text !== source.text) updates.set(id, text)
  }
  return updates
}
