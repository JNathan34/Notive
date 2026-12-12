import { id, sha } from '../core/bytes.ts'
import { RequestError } from '../providers/http.ts'
import { verifiedRead, validateListing, type Provider } from '../providers/index.ts'
import type { RemoteFile } from '../types/index.ts'

// Run on a newly created empty test root only. Keep the two snapshots and
// the binary for manual inspection in the storage provider’s own interface.
export async function checkStorage(p: Provider, expectedAccount: string, large = false) {
  const passed: string[] = []
  const step = (ok: boolean, name: string) => {
    if (!ok) throw Error('Check failed at ' + name)
    passed.push(name)
  }
  const health = await p.health()
  step(health.account === expectedAccount, 'Account binding')
  const initial = await p.list()
  validateListing(initial)
  step(!initial.incremental && !initial.files.length && !initial.folders?.length, 'Empty new vault')
  await p.folder?.('Research')
  const verify = async (file: RemoteFile, body: Blob, label: string) => {
    const actual = await verifiedRead(p, file)
    step(actual.hash === (await sha(body)), label)
  }
  const path = 'Research/Résumé 旅.md',
    first = new Blob(['---\r\ntags: [check]\r\n---\r\n# First\r\n'])
  const a = await p.write(path, first, undefined, id())
  step(a.path === path && !!a.rev, 'Unicode note creation')
  await verify(a, first, 'Original bytes')
  const checkpoint = await p.list()
  validateListing(checkpoint)
  step(
    checkpoint.files.some((f) => f.path === path && f.id === a.id),
    'Folder discovery',
  )
  const next = new Blob([first, '\r\nSecond reading.\r\n'])
  const b = await p.write(path, next, a, id())
  step(b.id === a.id && b.rev !== a.rev, 'Stable identity and new revision')
  let rejected = false
  try {
    await p.write(path, new Blob(['outdated']), a, id())
  } catch (e) {
    rejected = e instanceof RequestError && [409, 412].includes(e.status)
  }
  step(rejected, 'Stale update rejected')
  await verify(b, next, 'Newer version retained')
  if (p.capabilities.history) {
    const revisions = await p.history?.(b)
    step(!!revisions?.some((r) => r.rev === a.rev), 'Earlier provider version')
  }
  const c = await p.move(b, 'Completed/Checks.md', id())
  step(c.id === b.id && c.path === 'Completed/Checks.md', 'Move and rename')
  await verify(c, next, 'Moved content')
  const changed = await p.list(checkpoint.cursor)
  validateListing(changed)
  step(
    changed.files.some((f) => f.id === c.id && f.path === c.path),
    'Changes since checkpoint',
  )
  const data = new Uint8Array(large ? 12 * 1024 * 1024 + 17 : 4200)
  for (let i = 0; i < data.length; i++) data[i] = (i * 197 + 17) % 251
  const blob = new Blob([data])
  const file = await p.write('Attachments/check.bin', blob, undefined, id())
  await verify(file, blob, large ? 'Multi-chunk size attachment' : 'Binary attachment')
  const blank = await p.write('Empty.md', new Blob(), undefined, id())
  await verify(blank, new Blob(), 'Zero-byte Markdown')
  step(p.capabilities.recoverable, 'Recoverable deletion declared')
  await p.trash(blank, id())
  const final = await p.list()
  validateListing(final)
  step(
    !final.incremental &&
      !final.files.some((f) => f.id === blank.id) &&
      final.files.some((f) => f.id === file.id) &&
      final.files.some((f) => f.id === c.id),
    'Only the disposable blank file left the live listing',
  )
  return {
    passed,
    capabilities: health.capabilities,
    cursorObserved: !!checkpoint.cursor && checkpoint.cursor !== 'scan',
  }
}
