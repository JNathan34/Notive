import { it, expect } from 'vitest'
import { isoWeek, periodNote, filterJobs } from '../packages/core/planning.ts'
import { toggleTask } from '../packages/core/actions.ts'
import { analyse } from '../packages/core/markdown.ts'
import { makeEntry } from '../packages/storage/db.ts'
import type { Vault } from '../packages/types/index.ts'

const v: Vault = {
  id: 'a',
  name: 'Field work',
  format: 1,
  created: 1,
  colours: {},
  icons: {},
  saved: [],
  recent: [],
}
it('uses ISO week years and rejects impossible calendar dates', () => {
  expect(isoWeek(new Date(2021, 0, 1))).toBe('2020-W53')
  expect(isoWeek(new Date(2021, 0, 4))).toBe('2021-W01')
  expect(periodNote(v, [], 'week', '2025-12-29').path).toBe('Weekly Notes/2026-W01.md')
  expect(periodNote(v, [], 'month', '2024-02-29').path).toBe('Monthly Notes/2024-02.md')
  expect(() => periodNote(v, [], 'day', '2025-02-29')).toThrow()
  const seed = makeEntry(v.id, {
    path: 'Templates/Meet.md',
    kind: 'note',
    text: '{{title}} / {{vault}} / {{week}}',
  })
  expect(periodNote({ ...v, dailyTemplate: seed.id }, [seed], 'day', '2025-12-31').text).toBe(
    '2025-12-31 / Field work / 2026-W01',
  )
})
it('preserves dates in labels, avoids duplicating the next task and checks stale labels', () => {
  const line = '- [ ] Read the 2026-01-31 report @due(2026-01-31) @repeat(Monthly)'
  const item = analyse(line).tasks[0]
  const next = toggleTask(line, item)
  expect(next).toContain('- [ ] Read the 2026-01-31 report @due(2026-02-28)')
  expect(toggleTask(toggleTask(next, analyse(next).tasks[0]), item)).toBe(next)
  expect(() => toggleTask(line.replace('Read', 'File'), item)).toThrow()
  const bad = line.replace('@due(2026-01-31)', '@due(2026-02-31)')
  expect(() => toggleTask(bad, analyse(bad).tasks[0])).toThrow()
})
it('computes progress for a folder including descendants and orders tasks by due date and priority', () => {
  const tasks = analyse('- [ ] A @priority(low)\n- [x] B\n- [ ] C @priority(High)').tasks.map((t) => ({
    ...t,
    id: 'a',
  }))
  const paths = new Map([
    ['a', 'Research/Meetings/Plan.md'],
    ['b', 'Research2/Final.md'],
  ])
  const result = filterJobs([...tasks, { ...tasks[0], id: 'b' }], paths, 'Research', 'plan', 'Open')
  expect(result.total).toBe(3)
  expect(result.done).toBe(1)
  expect(result.shown[0].label).toContain('C')
})
