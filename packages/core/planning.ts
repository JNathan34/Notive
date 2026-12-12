import type { Entry, Task, Vault } from '../types/index.ts'
import { dateKey, renderTemplate, templates } from './templates.ts'
import { fold, inside } from '../security/paths.ts'

export type Period = 'day' | 'week' | 'month'
export type Job = Task & { id: string }
export function isoWeek(day: Date) {
  // The year of a Thursday identifies its ISO week-year, including New Year boundaries.
  const d = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()))
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7))
  const year = d.getUTCFullYear(),
    start = Date.UTC(year, 0, 1)
  const number = Math.ceil(((d.getTime() - start) / 86400000 + 1) / 7)
  return year + '-W' + String(number).padStart(2, '0')
}
export function periodNote(v: Vault, files: Entry[], period: Period = 'day', date = dateKey()) {
  const d = new Date(date + 'T12:00:00')
  if (!Number.isFinite(d.getTime()) || dateKey(d) !== date) throw Error('Choose a valid calendar date.')
  const week = isoWeek(d),
    month = date.slice(0, 7)
  const [folder, title, templateId, fallback] = {
    day: ['Daily Notes', date, v.dailyTemplate, 'Daily planning'],
    week: ['Weekly Notes', week, v.weeklyTemplate, 'Weekly planning'],
    month: ['Monthly Notes', month, v.monthlyTemplate, 'Monthly planning'],
  }[period] as [string, string, string | undefined, string]
  const template =
    files.find((f) => f.id === templateId && !f.deleted && f.kind === 'note')?.text ??
    templates[fallback]
  return {
    path: folder + '/' + title + '.md',
    text: renderTemplate(template, { date, week, month, title, folder, vault: v.name }),
  }
}
export function filterJobs(
  tasks: Job[],
  paths: Map<string, string>,
  folder: string,
  query: string,
  mode: string,
) {
  const term = fold(query.trim())
  const matching = tasks.filter((t) => {
    const path = paths.get(t.id)
    return (
      path !== undefined &&
      inside(path, folder) &&
      (!term || fold(path).includes(term) || fold(t.label).includes(term))
    )
  })
  const rank = (t: Job) =>
    t.priority === 'high' ? 0 : t.priority === 'medium' ? 1 : t.priority === 'low' ? 2 : 3
  const shown = matching.filter((t) =>
    mode === 'Completed' ? t.done : mode === 'Upcoming' ? !t.done && !!t.due : !t.done,
  )
  shown.sort((a, b) => (a.due ?? 'z').localeCompare(b.due ?? 'z') || rank(a) - rank(b))
  const done = matching.reduce((n, t) => n + Number(t.done), 0)
  return { shown, done, total: matching.length }
}
