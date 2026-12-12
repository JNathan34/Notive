import { diff3Merge } from 'node-diff3'
import { ending, lines } from '../core/bytes.ts'

export type Part = { text: string } | { mine: string; theirs: string; base: string }
export function mergeParts(base: string, mine: string, theirs: string): Part[] {
  if (mine === theirs || base === theirs) return [{ text: mine }]
  if (base === mine) return [{ text: theirs }]
  const split = (s: string) => lines(s).match(/[^\n]*\n|[^\n]+$/g) ?? []
  const nl = ending(mine)
  const flatten = (s: string[]) => s.join('').replace(/\n/g, nl)
  const a = split(mine),
    b = split(theirs),
    o = split(base)
  if (
    Math.max(a.length, b.length, o.length) > 7500 ||
    Math.max(mine.length, theirs.length, base.length) > 2 * 1024 * 1024
  )
    return [{ mine, theirs, base }]
  return diff3Merge(a, o, b).map((r) =>
    r.ok
      ? { text: flatten(r.ok) }
      : { mine: flatten(r.conflict.a), theirs: flatten(r.conflict.b), base: flatten(r.conflict.o) },
  )
}
export function mergeText(base: string, mine: string, theirs: string) {
  const parts = mergeParts(base, mine, theirs)
  const conflict = parts.some((p) => 'mine' in p)
  return {
    conflict,
    parts,
    text: conflict ? undefined : parts.map((p) => ('text' in p ? p.text : '')).join(''),
  }
}
export function retryDelay(failures: number, providerMs = 0, random = Math.random()) {
  const ceiling = Math.min(5 * 60 * 1000, 1500 * 2 ** Math.min(12, Math.max(0, failures)))
  return Math.max(providerMs, Math.round(ceiling * (0.6 + 0.4 * random)))
}
