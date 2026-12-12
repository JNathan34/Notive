import { fold, leaf, folderOf } from '../security/paths.ts'
import type { Entry, Hit } from '../types/index.ts'
import { LinkIndex } from '../core/markdown.ts'

const words = (s: string) => fold(s).match(/[\p{L}\p{N}_]+/gu) ?? []
const tokens = (q: string) => q.match(/(?:[\w.-]+:)?"(?:\\.|[^"\\])*"|\(|\)|[^\s()"]+/gu) ?? []
const union = (a: Set<string>, b: Set<string>) => new Set([...a, ...b])
const intersect = (a: Set<string>, b: Set<string>) =>
  new Set([...(a.size < b.size ? a : b)].filter((id) => (a.size < b.size ? b : a).has(id)))
function close(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  if (a.length > b.length) return close(b, a)
  let i = 0,
    j = 0,
    errors = 0
  while (i < a.length && j < b.length) {
    if (a[i] !== b[j]) {
      if (++errors > 1) return false
      if (a.length === b.length) i++
    } else i++
    j++
  }
  return errors + (b.length - j) <= 1
}
type Doc = { terms: Set<string>; body: string; path: string; metadata: string }
export class SearchIndex {
  links = new LinkIndex()
  private postings = new Map<string, Set<string>>()
  private docs = new Map<string, Doc>()
  constructor(entries: Entry[] = []) {
    this.update(entries)
  }
  update(entries: Entry[], removed: string[] = []) {
    this.links.update(entries, removed)
    for (const id of [...removed, ...entries.map((f) => f.id)]) {
      const doc = this.docs.get(id)
      if (doc)
        for (const term of doc.terms) {
          const p = this.postings.get(term)
          p?.delete(id)
          if (!p?.size) this.postings.delete(term)
        }
      this.docs.delete(id)
    }
    for (const f of entries) {
      if (f.deleted || f.kind === 'folder') continue
      const a = this.links.analyses.get(f.id)!
      const body = fold(f.kind === 'note' ? f.text : ''),
        path = fold(f.path),
        metadata = fold(a.aliases.join(' '))
      const terms = new Set(words(path + ' ' + body + ' ' + metadata))
      this.docs.set(f.id, { body, path, terms, metadata })
      for (const term of terms) {
        const p = this.postings.get(term) ?? new Set<string>()
        p.add(f.id)
        this.postings.set(term, p)
      }
    }
  }
  mentions(id: string, names: string[], limit = 30) {
    const result: string[] = []
    if (!names.length) return result
    const incoming = this.links.incoming.get(id)
    for (const [key, doc] of this.docs) {
      if (key !== id && !incoming?.has(key) && names.some((name) => name && doc.body.includes(name))) {
        result.push(key)
        if (result.length >= limit) break
      }
    }
    return result
  }
  find(query: string, limit = 80, offset = 0): Hit[] {
    if (query.length > 512) throw Error('Search is limited to 512 characters.')
    const args = tokens(query.trim()),
      terms: string[] = [],
      all = () => new Set(this.docs.keys())
    if (args.length > 64) throw Error('Use up to 64 search terms.')
    const match = (raw: string) => {
      const [key = '', value = ''] = raw.startsWith('#')
        ? ['tag', raw.slice(1)]
        : (/^([\w.-]+):(.*)$/u.exec(raw)?.slice(1) ?? ['', raw])
      const k = fold(key),
        v = fold(value.replace(/^"|"$/g, '').replace(/\\"/g, '"'))
      const ids = new Set<string>()
      if (k === 'tag') {
        for (const [tag, members] of this.links.tagMembers)
          if (fold(tag) === v) for (const key of members) ids.add(key)
        return ids
      }
      if (k) {
        for (const [id, f] of this.links.entries) {
          const a = this.links.analyses.get(id)!
          let yes = false
          switch (k) {
            case 'file':
            case 'name':
              yes = fold(leaf(f.path)).includes(v)
              break
            case 'path':
            case 'folder':
              yes = fold(folderOf(f.path)).includes(v)
              break
            case 'type':
              yes = f.kind === v
              break
            case 'attachment':
              yes = f.kind === 'asset' && fold(leaf(f.path)).includes(v)
              break
            case 'after':
              yes = f.edited >= Date.parse(v)
              break
            case 'before':
              yes = f.edited < Date.parse(v)
              break
            case 'is':
              yes =
                v === 'pinned'
                  ? !!f.pinned
                  : v === 'favourite'
                    ? !!f.favourite
                    : v === 'task'
                      ? a.tasks.some((t) => !t.done)
                      : v === 'orphan'
                        ? !this.links.outgoing.get(id)?.size && !this.links.incoming.get(id)?.size
                        : false
              break
            case 'prop':
            case 'property': {
              const [field, ...rest] = v.split('=')
              yes = Object.entries(a.properties).some(
                ([name, x]) =>
                  fold(name) === field && (!rest.length || fold(String(x)).includes(rest.join('='))),
              )
              break
            }
            default:
              yes =
                k.startsWith('prop.') &&
                Object.entries(a.properties).some(
                  ([name, x]) => fold(name) === k.slice(5) && fold(String(x)).includes(v),
                )
          }
          if (yes) ids.add(id)
        }
        return ids
      }
      const fuzzy = v.endsWith('~') && !raw.startsWith('"'),
        term = fuzzy ? v.slice(0, -1) : v
      if (!term) return ids
      terms.push(term)
      if (/^[\p{L}\p{N}_]+$/u.test(term) && !raw.startsWith('"')) {
        for (const [word, p] of this.postings)
          if (word.includes(term) || (fuzzy && close(term, word))) for (const id of p) ids.add(id)
        return ids
      }
      for (const [id, d] of this.docs)
        if (d.body.includes(term) || d.path.includes(term) || d.metadata.includes(term)) ids.add(id)
      return ids
    }
    let pos = 0
    const factor = (): Set<string> => {
      const raw = args[pos++]
      if (!raw) throw Error('Enter a term after the operator.')
      if (raw === '(') {
        const result = or()
        if (args[pos++] !== ')') throw Error('Close the search group.')
        return result
      }
      if (raw === ')') throw Error('Unexpected closing parenthesis.')
      if (raw === 'NOT' || raw.startsWith('-')) {
        const found = raw === 'NOT' ? factor() : match(raw.slice(1))
        const result = all()
        for (const id of found) result.delete(id)
        return result
      }
      return match(raw)
    }
    function and() {
      let result = factor()
      while (pos < args.length && args[pos] !== 'OR' && args[pos] !== ')') {
        if (args[pos] === 'AND') pos++
        result = intersect(result, factor())
      }
      return result
    }
    function or() {
      let result = and()
      while (args[pos] === 'OR') {
        pos++
        result = union(result, and())
      }
      return result
    }
    const found = args.length ? or() : all()
    if (pos !== args.length) throw Error('Check your search parentheses.')
    const matches = [...found].map((id) => {
      const f = this.links.entries.get(id)!,
        doc = this.docs.get(id)!
      const score = terms.reduce(
        (score, term) =>
          score +
          (doc.path.includes(term) ? 7 : 0) +
          (doc.metadata.includes(term) ? 3 : 0) +
          (doc.body.includes(term) ? 1 : 0),
        0,
      )
      return { id, score, edited: f.edited }
    })
    matches.sort((a, b) => b.score - a.score || b.edited - a.edited || a.id.localeCompare(b.id))
    return matches.slice(offset, offset + limit).map(({ id, score }) => {
      const f = this.links.entries.get(id)!,
        doc = this.docs.get(id)!
      const first = Math.min(...terms.map((term) => doc.body.indexOf(term)).filter((p) => p >= 0))
      const start = Number.isFinite(first) ? Math.max(0, first - 54) : 0
      const snippet =
        (start ? '…' : '') +
        f.text
          .slice(start, start + 185)
          .replace(/\s+/g, ' ')
          .trim()
      return { id, path: f.path, snippet, score, terms }
    })
  }
}
