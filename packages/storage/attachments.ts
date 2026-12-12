import { ending, kindOf, lines, mediaType } from '../core/bytes.ts'
import { encodedPath } from '../core/markdown.ts'
import { fileLimit } from '../providers/upload.ts'
import { fold, segment, join } from '../security/paths.ts'
import { change, created, StaleWrite, type Library, type RevisionWrite } from './db.ts'
import type { Entry } from '../types/index.ts'

export interface AttachmentTarget {
  id: string
  source: string
  position: number
}
export interface ReadingFiles {
  done: number
  total: number
  committing: boolean
}
export interface AttachmentOptions {
  signal?: AbortSignal
  progress?: (p: ReadingFiles) => void
}

// CodeMirror exposes LF-normalized offsets. Insertions must leave even a
// mixture of CRLF, CR and LF in the surrounding Markdown untouched.
function offsetOf(text: string, offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > lines(text).length) throw new StaleWrite()
  let index = 0
  for (let n = 0; n < offset; n++, index++) {
    if (text[index] === '\r' && text[index + 1] === '\n') index++
  }
  if (index > 0 && /[\uD800-\uDBFF]/.test(text[index - 1]) && /[\uDC00-\uDFFF]/.test(text[index] ?? ''))
    throw new StaleWrite()
  return index
}

function destination(name: string, seen: Set<string>) {
  const clean = segment(name)
  if (kindOf(clean) !== 'asset') throw Error('Use vault import for Markdown notes and canvas files.')
  const dot = clean.lastIndexOf('.')
  const base = dot > 0 ? clean.slice(0, dot) : clean,
    ext = dot > 0 ? clean.slice(dot) : ''
  for (let n = 1; n <= 60001; n++) {
    const path = join('Attachments', n === 1 ? clean : segment(base + ' ' + n + ext))
    if (!seen.has(fold(path))) {
      seen.add(fold(path))
      return path
    }
  }
  throw Error('Choose a different attachment name.')
}

async function read(file: File, advance: (n: number) => void, signal?: AbortSignal) {
  const pieces: Uint8Array<ArrayBuffer>[] = []
  const reader = file.stream().getReader()
  let size = 0
  const cancel = () => {
    void reader.cancel().catch(() => {})
  }
  try {
    signal?.addEventListener('abort', cancel, { once: true })
    for (;;) {
      signal?.throwIfAborted()
      const chunk = await reader.read()
      signal?.throwIfAborted()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > file.size) throw Error('File changed during import. Retry with a fresh copy.')
      pieces.push(new Uint8Array(chunk.value))
      advance(chunk.value.byteLength)
    }
    if (size !== file.size) throw Error('Incomplete attachment. Choose the file again.')
    return new Blob(pieces, { type: mediaType(file.name) })
  } finally {
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export async function attachFiles(
  db: Library,
  source: Entry,
  target: AttachmentTarget,
  items: File[],
  options: AttachmentOptions = {},
) {
  if (
    source.kind !== 'note' ||
    source.deleted ||
    source.id !== target.id ||
    lines(source.text) !== target.source
  )
    throw new StaleWrite()
  if (!items.length || items.length > 32 || items.some((f) => f.size > fileLimit))
    throw Error('Choose 1 to 32 files of at most 96 MiB each.')
  const total = items.reduce((sum, f) => sum + f.size, 0)
  if (total > 256 * 1024 * 1024) throw Error('Choose up to 256 MiB at a time.')
  const at = offsetOf(source.text, target.position)
  const seen = new Set(
    (await db.entries(source.vault)).filter((f) => !f.deleted).map((f) => fold(f.path)),
  )
  const paths = items.map((f) => destination(f.name, seen))
  const links = paths
    .map((path) =>
      /[\[\]#]/.test(path)
        ? '![Attachment](' + encodedPath(source.path, path) + ')'
        : '![[/' + path + ']]',
    )
    .join(ending(source.text))
  const text = source.text.slice(0, at) + links + source.text.slice(at)
  const writes: RevisionWrite[] = [change(source, { text })]
  let done = 0,
    last = -1
  const report = (n: number) => {
    done += n
    if (last < 0 || done === total || done - last >= 256 * 1024) {
      last = done
      options.progress?.({ done, total, committing: false })
    }
  }
  report(0)
  for (const [i, item] of items.entries()) {
    options.signal?.throwIfAborted()
    const data = await read(item, report, options.signal)
    writes.push(created(source.vault, { kind: 'asset', path: paths[i] }, data))
  }
  options.signal?.throwIfAborted()
  options.progress?.({ done, total, committing: true })
  // The original source revision, referenced blobs, history, file paths and
  // sync operations are stored in one transaction, including any new folders.
  const [file] = await db.commit(source.vault, writes, 'Attach files')
  return { file, links: lines(links), paths }
}
