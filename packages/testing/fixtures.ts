import { makeEntry } from '../storage/db.ts'
import type { Entry } from '../types/index.ts'
export function fixture(path: string, text = '', vault = 'test'): Entry {
  return makeEntry(vault, { kind: 'note', path, text })
}
export function benchmarkVault(total: number) {
  return Array.from({ length: total }, (_, i) =>
    fixture(
      `Topic ${i % 31}/Research ${i}.md`,
      `# Research ${i}\n\n#topic-${i % 37} Test observations on needle${i}.\n\n[[Research ${(i + 1) % total}]] [[Research ${(i + 71) % total}]]\n\n- [ ] Collect references\n`,
    ),
  )
}
