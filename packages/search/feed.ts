import type { VaultSnapshot } from '../storage/db.ts'
import type { Request } from './project.ts'

// The UI can debounce several commits into one worker message. Only use
// journal rows when they cover every revision since the last message.
export function projectionChanges(
  next: VaultSnapshot,
  previous?: VaultSnapshot,
): Pick<Request, 'changed' | 'removed' | 'reset'> {
  if (!previous || previous.vault !== next.vault)
    return { reset: true, changed: next.files, removed: [] }
  if (previous === next) return { changed: [], removed: [] }
  const span = next.version - previous.version
  const recent = next.recent ?? []
  if (
    previous.positions === next.positions &&
    next.layout === previous.layout &&
    span > 0 &&
    span <= recent.length
  ) {
    const ids = new Set(recent.slice(-span).flat())
    if ([...ids].every((id) => next.positions.has(id))) {
      return { changed: [...ids].map((id) => next.files[next.positions.get(id)!]), removed: [] }
    }
  }
  const changed = next.files.filter((file) => {
    const position = previous.positions.get(file.id)
    return position === undefined || previous.files[position].rev !== file.rev
  })
  const removed = previous.files.filter((file) => !next.positions.has(file.id)).map((file) => file.id)
  return { changed, removed }
}
