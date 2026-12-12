import { lazy, Suspense, useMemo, useRef, useState, type RefObject } from 'react'
import {
  PencilLine,
  FileCode2,
  BookOpen,
  Ellipsis,
  Maximize2,
  Minimize2,
  Star,
  X,
  ChevronRight,
  Columns2,
} from 'lucide-react'
import { IconButton, Loading } from '../../packages/ui/controls.tsx'
import type { EditorHandle } from '../../packages/editor/Editor.tsx'
import { analyse } from '../../packages/core/markdown.ts'
import { title, leaf, folderOf } from '../../packages/security/paths.ts'
import type { Entry, Reference } from '../../packages/types/index.ts'
import { toggleTask } from '../../packages/core/actions.ts'
import { errorText } from '../../packages/core/bytes.ts'
import { db, created, change } from '../../packages/storage/db.ts'
import { Attachment } from './Views.tsx'
import type { Drafts } from './hooks.ts'
import type { Action } from './FileActions.tsx'
const CanvasView = lazy(() => import('./Canvas.tsx').then((m) => ({ default: m.CanvasView })))
const Editor = lazy(() =>
  import('../../packages/editor/Editor.tsx').then((m) => ({ default: m.Editor })),
)
const Reader = lazy(() =>
  import('../../packages/editor/Reader.tsx').then((m) => ({ default: m.Reader })),
)
export type Mode = 'source' | 'live' | 'read'
interface Props {
  file: Entry
  files: Entry[]
  open: (f: Entry) => void
  tags: string[]
  drafts: Drafts
  editor: RefObject<EditorHandle | null>
  mode: Mode
  switchMode: (m: Mode) => void
  action: (a: Action) => void
  focusMode: boolean
  toggleFocus: () => void
  closeSplit?: () => void
  openSplit?: () => void
  resolve: (file: Entry, link: Reference) => Entry[]
  follow: (f: Entry, r: Reference) => void
  fragment?: string
  error: (s: string) => void
}
export function NotePane({
  file,
  files,
  open,
  tags,
  drafts,
  editor,
  mode,
  switchMode,
  action,
  focusMode,
  toggleFocus,
  closeSplit,
  openSplit,
  resolve,
  follow,
  fragment,
  error,
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const text = drafts.map.get(file.id)?.value ?? file.text
  const [loading, setLoading] = useState('')
  const attach = async (items?: File[]) => {
    if (!items) {
      input.current?.click()
      return
    }
    if (!items.length) return
    try {
      if (items.length > 32 || items.some((f) => f.size > 96 * 1024 * 1024))
        throw Error('Choose up to 32 attachments of at most 96 MiB each.')
      setLoading('Saving attachments…')
      const { assetPath } = await import('../../packages/storage/archive.ts')
      const writes = items.map((data) =>
        created(file.vault, { kind: 'asset', path: assetPath(data.name) }, data),
      )
      const links = writes.map((w) => '![[/' + w.entry.path + ']]').join('\n')
      await db.commit(file.vault, writes, 'Attach files')
      if (editor.current) editor.current.insert(links)
      else error('Files saved to Attachments. Reopen the editor to insert links.')
    } catch (e) {
      error(errorText(e))
    } finally {
      setLoading('')
    }
  }
  const bind = useMemo(
    () => ({
      resolve: (r: Reference) => resolve(file, r),
      follow: (r: Reference) => follow(file, r),
      toggle: (i: number) => {
        try {
          const job = analyse(file.text).tasks[i]
          if (!job) throw Error('Open the editor to change this task.')
          drafts.edit(file, toggleTask(drafts.map.get(file.id)?.value ?? file.text, job))
        } catch (e) {
          error(errorText(e))
        }
      },
    }),
    [file, resolve, follow, drafts],
  )
  return (
    <div className="pane">
      <div className="noteTop">
        <button
          className="breadcrumb"
          title={'Rename ' + file.path}
          onClick={() => action({ op: 'rename', files: [file] })}
        >
          {folderOf(file.path) && (
            <>
              <span className="trim">{folderOf(file.path)}</span>
              <ChevronRight />
            </>
          )}
          <b className="trim">{file.kind === 'note' ? title(file.path) : leaf(file.path)}</b>
        </button>
        <div className="tools">
          {file.kind === 'note' && (
            <div className="modes">
              {(
                [
                  ['source', 'Source', FileCode2],
                  ['live', 'Edit', PencilLine],
                  ['read', 'Read', BookOpen],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  aria-label={label}
                  title={label}
                  aria-pressed={mode === key}
                  onClick={() => switchMode(key)}
                >
                  <Icon />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
          {!closeSplit && (
            <IconButton
              label={file.favourite ? 'Remove favourite' : 'Add favourite'}
              aria-pressed={!!file.favourite}
              className="favourite"
              onClick={() =>
                drafts
                  .flush()
                  .then(async () => {
                    const latest = await db.files.get(file.id)
                    if (latest)
                      await db.commit(
                        file.vault,
                        [change(latest, { favourite: !latest.favourite })],
                        'Favourite',
                      )
                  })
                  .catch((e) => error(errorText(e)))
              }
            >
              <Star fill={file.favourite ? 'currentColor' : 'none'} />
            </IconButton>
          )}
          {openSplit && (
            <IconButton className="splitBtn" label="Open a second pane" onClick={openSplit}>
              <Columns2 />
            </IconButton>
          )}
          {!closeSplit && (
            <IconButton
              className="focusBtn"
              label={focusMode ? 'Exit focus mode' : 'Focus mode'}
              onClick={toggleFocus}
            >
              {focusMode ? <Minimize2 /> : <Maximize2 />}
            </IconButton>
          )}
          <IconButton label="File options" onClick={() => action({ op: 'menu', files: [file] })}>
            <Ellipsis />
          </IconButton>
          {closeSplit && (
            <IconButton label="Close second pane" onClick={closeSplit}>
              <X />
            </IconButton>
          )}
        </div>
      </div>
      {loading && <small role="status">{loading}</small>}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Attachments"
        onChange={(e) => {
          void attach(Array.from(e.currentTarget.files ?? []))
          e.currentTarget.value = ''
        }}
      />
      <Suspense fallback={<Loading label="Opening document…" />}>
        {file.kind === 'note' ? (
          mode === 'read' ? (
            <div className="readScroll">
              <Reader file={file} fragment={fragment} {...bind} />
            </div>
          ) : (
            <Editor
              file={file}
              ref={editor}
              text={text}
              files={files}
              livePreview={mode === 'live'}
              tags={tags}
              attach={attach}
              change={(value) => drafts.edit(file, value)}
              follow={bind.follow}
            />
          )
        ) : file.kind === 'canvas' ? (
          <CanvasView
            key={file.id}
            text={text}
            files={files}
            open={open}
            change={(value) => drafts.edit(file, value)}
            error={error}
          />
        ) : (
          <Attachment file={file} />
        )}
      </Suspense>
    </div>
  )
}
