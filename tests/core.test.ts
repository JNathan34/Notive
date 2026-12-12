import { describe, it, expect } from 'vitest'
import { pathOf, fold, checkTree, allowed, safeOrigin } from '../packages/security/paths.ts'
import type { Grant } from '../packages/types/index.ts'
import { analyse, LinkIndex, rewrites, setProperties } from '../packages/core/markdown.ts'
import { toggleTask, linkResolver } from '../packages/core/actions.ts'
import { Projector } from '../packages/search/project.ts'
import { SearchIndex } from '../packages/search/index.ts'
import { neighboursByDirection, countLabel } from '../packages/graph/browse.ts'
import { layout, defaults, neighbours } from '../packages/graph/index.ts'
import { fixture } from '../packages/testing/fixtures.ts'
import { renderTemplate } from '../packages/core/templates.ts'

describe('portable paths', () => {
  it('rejects traversal, reserved, absolute and control names', () => {
    for (const path of [
      '../secrets.md',
      './file.md',
      '/root',
      'a//b',
      'C:\\bad',
      'one/../two',
      'NUL.txt',
      'x/COM1.md',
      'x/aux',
      'test.',
      'name\u0000',
      'x/.git/a',
      '.vault/secrets',
      'bad:name.md',
      'bad\u202efile',
    ])
      expect(() => pathOf(path)).toThrow()
  })
  it('normalises Unicode and detects collisions', () => {
    expect(pathOf('caf\u0065\u0301.md')).toBe('café.md')
    expect(fold('MaRK')).toBe('mark')
    expect(() =>
      checkTree([
        { path: 'A.md', kind: 'note' },
        { path: 'a.MD', kind: 'note' },
      ]),
    ).toThrow()
    expect(() =>
      checkTree([
        { path: 'file.md', kind: 'note' },
        { path: 'file.md/d.md', kind: 'note' },
      ]),
    ).toThrow()
    expect(() =>
      checkTree([
        { path: 'Foo/a.md', kind: 'note' },
        { path: 'foo/b.md', kind: 'note' },
      ]),
    ).toThrow()
  })
  it('confines authority by segment, capability and vault', () => {
    const g: Grant = {
      vault: 'a',
      id: 'client',
      name: 'assistant',
      folders: ['Work'],
      paused: false,
      permissions: ['read'],
      expires: 100,
    }
    expect(allowed(g, 'a', 'Work/a.md', 'read', 1)).toBe(true)
    for (const p of ['Work2/a.md', 'Work/../b.md', 'work/b.md', 'Personal/Work/a.md'])
      expect(allowed(g, 'a', p, 'read', 1)).toBe(false)
    expect(allowed(g, 'b', 'Work/a.md', 'read', 1)).toBe(false)
    expect(allowed(g, 'a', 'Work/a.md', 'edit', 1)).toBe(false)
    expect(allowed(g, 'a', 'Work/a.md', 'read', 101)).toBe(false)
    expect(allowed({ ...g, paused: true }, 'a', 'Work/a.md', 'read', 1)).toBe(false)
    expect(() => safeOrigin('http://vault.example.org')).toThrow()
    expect(safeOrigin('http://localhost:4180')).toBe('http://localhost:4180')
  })
})
describe('Markdown semantics', () => {
  it('ignores code and escaped references, reads aliases, tasks and headings', () => {
    const text =
      '---\r\naliases: [Alias, "A B"]\r\ntags: [home]\r\n---\r\n# Plan\r\n![[Other#^p|label]] #todo\r\n- [ ] Write @due(2026-01-31) @repeat(monthly)\r\n`[[ignore]]`\r\n\r\n```md\r\n[[skip]]\r\n```'
    const a = analyse(text)
    expect(a.links.map((l) => l.target)).toEqual(['Other'])
    expect(a.tags).toEqual(['home', 'todo'])
    expect(a.aliases).toEqual(['Alias', 'A B'])
    expect(a.headings[0].title).toBe('Plan')
    expect(a.links[0].embed).toBe(true)
    expect(a.links[0].fragment).toBe('^p')
    expect(toggleTask(text, a.tasks[0])).toContain(
      '- [x] Write @due(2026-01-31) @repeat(monthly)\r\n- [ ] Write @due(2026-02-28)',
    )
  })
  it('preserves body, BOM and unknown keys in an explicit property edit', () => {
    const r = setProperties('\uFEFF---\r\nother: 4 # important\r\n---\r\nA\r\n', { tags: ['red'] })
    expect(r.startsWith('\uFEFF---\r\n')).toBe(true)
    expect(r).toContain('other: 4 # important')
    expect(r.endsWith('---\r\nA\r\n')).toBe(true)
    expect(analyse(r).tags).toEqual(['red'])
    expect(() => setProperties('---\nfoo: [a\n---\nbody', { tags: ['x'] })).toThrow()
  })
  it('rewrites only uniquely resolved source ranges', () => {
    const a = fixture('A.md', '[[B#h|view]] [label](B.md) `[[B]]` [[duplicate]]'),
      b = fixture('B.md'),
      c = fixture('x/duplicate.md'),
      d = fixture('y/duplicate.md')
    const links = new LinkIndex([a, b, c, d])
    expect(links.incoming.get(b.id)?.has(a.id)).toBe(true)
    expect(links.unresolved.get(a.id)?.length).toBe(1)
    expect(
      rewrites(
        links,
        new Map([
          [b.id, 'Work/New.md'],
          [c.id, 'Changed.md'],
        ]),
      ).get(a.id),
    ).toBe('[[Work/New#h|view]] [label](Work/New.md) `[[B]]` [[duplicate]]')
    links.update([], [d.id])
    expect(links.outgoing.get(a.id)?.has(c.id)).toBe(true)
  })
  it('performs text-only template substitution', () => {
    expect(renderTemplate('{{title}} {{unknown}} {{run()}}', { title: 'Hi' })).toBe(
      'Hi {{unknown}} {{run()}}',
    )
  })
})
describe('local search and graph', () => {
  it('filters, combines and updates a document', () => {
    const a = fixture('Work/One.md', '---\nstatus: open\n---\nA lovely river #water'),
      b = fixture('Two.md', 'Red earth')
    const s = new SearchIndex([a, b])
    for (const q of [
      'file:One',
      'folder:Work',
      'tag:water',
      'prop:status=open',
      '"lovely river"',
      'rivrr~',
      '(river OR earth) AND NOT red',
    ])
      expect(s.find(q).map((h) => h.id)).toEqual([a.id])
    s.update([{ ...a, text: 'forest' }])
    expect(s.find('water')).toHaveLength(0)
    expect(s.find('forest OR earth')).toHaveLength(2)
    expect(() => s.find('(forest')).toThrow()
  })
  it('includes isolated nodes, filters depth and renders unresolved links', () => {
    const a = fixture('A.md', '[[B]]'),
      b = fixture('B.md', '[[C]]'),
      c = fixture('C.md', '[[ghost]]'),
      d = fixture('D.md')
    const s = new SearchIndex([a, b, c, d])
    expect(neighbours(s, a.id, 1).size).toBe(2)
    expect(layout(s, a.id, defaults).nodes).toHaveLength(4)
    expect(layout(s, a.id, { ...defaults, mode: 'orphans' }).nodes.map((n) => n.id)).toEqual([d.id])
    expect(
      layout(s, a.id, { ...defaults, mode: 'missing' }).nodes.some((n) => n.name === 'ghost'),
    ).toBe(true)
  })
})

it('avoids reindexing sources for a body edit and refreshes aliases on a title edit', () => {
  const a = fixture('A.md', '[[Alias]]'),
    b = fixture('Folder/B.md', '---\naliases: [Alias]\n---\nBody')
  const index = new LinkIndex([a, b])
  const ref = analyse(a.text).links[0]
  expect(linkResolver([a, b])(a, ref)[0].id).toBe(b.id)
  const edited = { ...b, text: b.text + ' changed' }
  const dirty = index.update([edited])
  expect(dirty.size).toBe(1)
  expect(index.incoming.get(b.id)?.has(a.id)).toBe(true)
  const rename = { ...b, text: '---\naliases: [New alias]\n---\nContent' }
  expect(index.update([rename]).has(a.id)).toBe(true)
  expect(index.unresolved.get(a.id)?.[0].target).toBe('Alias')
  expect(linkResolver([a, rename])(a, ref)).toHaveLength(0)
  index.update([], [b.id])
  expect(index.names.size).toBe(2)
})

it('edits and removes individual YAML fields without changing the body and blocks cyclic metadata', () => {
  const original = '\uFEFF---\r\nstatus: ready # keep\r\ncustom:\r\n  tool: one\r\n---\r\nBody\r\n'
  const changed = setProperties(original, { tags: ['field', 'study'], status: 'done' })
  expect(analyse(changed).tags).toEqual(['field', 'study'])
  expect(changed.startsWith('\uFEFF---\r\n')).toBe(true)
  expect(changed.endsWith('---\r\nBody\r\n')).toBe(true)
  expect(changed).toContain('# keep')
  const removed = setProperties(changed, { status: null })
  expect(analyse(removed).properties.status).toBeUndefined()
  expect(analyse(removed).properties.custom).toEqual({ tool: 'one' })
  const cyclic = '---\nlist: &list [*list]\n---\nBody'
  expect(!!analyse(cyclic).warning).toBe(true)
  expect(() => setProperties(cyclic, { status: 'done' })).toThrow()
})

it('refreshes cached mentions, shared destinations, tags and task membership after updates', () => {
  const p = new Projector()
  const a = fixture('Trail.md', '---\naliases: [Ridge]\n---\n#Fresh [[Hill]]')
  const b = fixture('Sketch.md', 'Ridge #Fresh [[Hill]] [[Hill]]\n- [ ] Paint')
  const c = fixture('Market.md', '[[Trail]] #fresh')
  const d = fixture('Hill.md', 'Clouds')
  const opts = {
    version: 1,
    focus: a.id,
    changed: [a, b, c, d],
    removed: [],
    details: true,
    tasks: true,
  }
  const start = p.run(opts)
  expect(start.summary.mentions).toEqual([b.id])
  expect(start.summary.incoming).toEqual([c.id])
  expect(start.summary.related).toEqual([b.id])
  expect(start.tasks.map((t) => t.id)).toEqual([b.id])
  expect(p.index.links.related(a.id)[0].score).toBe(3)
  const search = p.run({ ...opts, changed: [], query: 'tag:fresh' })
  expect(search.hits).toHaveLength(3)
  expect(search.summary === start.summary).toBe(true)
  expect(p.run({ ...opts, changed: [], details: false }).summary.mentions).toHaveLength(0)
  const altered = p.run({
    ...opts,
    changed: [{ ...b, text: '[[Ridge]] #blue' }],
    removed: [c.id],
    query: '#FRESH',
  })
  expect(altered.hits.map((h) => h.id)).toEqual([a.id])
  expect(altered.summary.mentions).toHaveLength(0)
  expect(altered.summary.incoming).toEqual([b.id])
  expect(altered.summary.related).toHaveLength(0)
  expect(altered.tasks).toHaveLength(0)
  expect(altered.tags).toEqual(['Fresh', 'blue'])
  const gone = p.run({ ...opts, changed: [{ ...a, text: 'new' }], removed: [b.id] })
  expect(gone.tags).toHaveLength(0)
  expect(gone.summary.incoming).toHaveLength(0)
})

it('browses visible graph edges in both directions without duplicate votes', () => {
  const a = fixture('Clouds.md', '[[Ice]] [[Ice]]'),
    b = fixture('Ice.md', '[[Clouds]] [[Sea]]'),
    c = fixture('Sea.md')
  const g = layout(new SearchIndex([a, b, c]), a.id, defaults)
  const selected = g.nodes.find((n) => n.id === b.id)!
  const links = neighboursByDirection(g, selected)
  expect(links.incoming.map((n) => n.id)).toEqual([a.id])
  expect(links.outgoing.map((n) => n.id).sort()).toEqual([a.id, c.id].sort())
  const filtered = layout(new SearchIndex([a, b, c]), a.id, { ...defaults, relation: 'mutual' })
  expect(
    neighboursByDirection(
      filtered,
      filtered.nodes.find((n) => n.id === b.id),
    ).outgoing.map((n) => n.id),
  ).toEqual([a.id])
  expect(countLabel(1, 'node')).toBe('1 node')
  expect(countLabel(2, 'node')).toBe('2 nodes')
})
