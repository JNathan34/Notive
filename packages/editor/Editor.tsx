import { useLayoutEffect, useRef, useImperativeHandle, type Ref } from 'react'
import { EditorState, Compartment, EditorSelection, Transaction } from '@codemirror/state'
import { EditorView, keymap, drawSelection, placeholder, highlightSpecialChars } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { autocompletion, completionKeymap, type CompletionContext } from '@codemirror/autocomplete'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { yamlFrontmatter } from '@codemirror/lang-yaml'
import { GFM } from '@lezer/markdown'
import { defaultHighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Heading2,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Code2,
  Link2,
  Brackets,
  Table2,
  Paperclip,
  Undo2,
  Redo2,
} from 'lucide-react'
import { languages } from './languages.ts'
import { live } from './live.ts'
import { IconButton } from '../ui/controls.tsx'
import { ending, lines } from '../core/bytes.ts'
import { reference } from '../core/markdown.ts'
import { stem } from '../security/paths.ts'
import type { AttachmentTarget } from '../storage/attachments.ts'
import type { Entry, Reference } from '../types/index.ts'

export interface EditorHandle {
  attachmentTarget: () => (AttachmentTarget & { insertSaved: (s: string) => void }) | undefined
  jump: (offset: number) => void
  focus: () => void
}
interface Props {
  file: Entry
  text: string
  livePreview: boolean
  files: Entry[]
  tags: string[]
  change: (text: string) => void
  attach: (files?: File[]) => void
  follow: (link: Reference) => void
  ref?: Ref<EditorHandle>
}
const actions = [
  ['Heading', Heading2, '## ', '', 'line'],
  ['Bold', Bold, '**', '**'],
  ['Italic', Italic, '*', '*'],
  ['Underline', Underline, '<u>', '</u>'],
  ['Strikethrough', Strikethrough, '~~', '~~'],
  ['Bullet list', List, '- ', '', 'line'],
  ['Numbered list', ListOrdered, '1. ', '', 'line'],
  ['Task list', ListTodo, '- [ ] ', '', 'line'],
  ['Block quote', Quote, '> ', '', 'line'],
  ['Code', Code2, '`', '`'],
  ['Insert link', Link2, '[', '](https://)'],
  ['Link a note', Brackets, '[[', ']]'],
  ['Insert table', Table2, '\n| Column | Column |\n| --- | --- |\n| ', ' |  |\n'],
] as const
function format(v: EditorView, index: number) {
  const a = actions[index],
    left = a[2],
    right = a[3],
    { from, to } = v.state.selection.main
  const start = a.length > 4 ? v.state.doc.lineAt(from).from : from
  const input = v.state.sliceDoc(start, to)
  const line = a.length > 4
  const content = line
    ? input
        .split('\n')
        .map((s, i) => (index === 6 ? i + 1 + '. ' : left) + s)
        .join('\n')
    : left + input + right
  const anchor = line ? start + content.length : start + left.length
  v.dispatch({
    changes: { from: start, to, insert: content },
    selection: EditorSelection.range(anchor, line ? anchor : anchor + input.length),
    scrollIntoView: true,
    userEvent: 'input',
  })
  v.focus()
  return true
}
export function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null),
    current = useRef(props)
  const mode = useRef(new Compartment())
  current.current = props
  useImperativeHandle(
    props.ref,
    () => ({
      attachmentTarget() {
        const v = view.current
        if (!v) return
        const source = v.state.doc,
          position = v.state.selection.main.to
        const id = current.current.file.id
        return {
          id,
          source: source.toString(),
          position,
          insertSaved(text) {
            if (view.current !== v || id !== current.current.file.id || source !== v.state.doc) return
            v.dispatch({
              changes: { from: position, insert: text },
              selection: { anchor: position + text.length },
              annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(true)],
            })
          },
        }
      },
      jump(offset) {
        const v = view.current
        if (v) {
          v.dispatch({
            selection: { anchor: Math.min(v.state.doc.length, offset) },
            scrollIntoView: true,
          })
          v.focus()
        }
      },
      focus() {
        view.current?.focus()
      },
    }),
    [],
  )
  useLayoutEffect(() => {
    const complete = (ctx: CompletionContext) => {
      const hit = ctx.matchBefore(/\[\[[^\]\n]*$/),
        tag = ctx.matchBefore(/#[\p{L}\p{N}_/-]*$/u)
      if (hit) {
        const close = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === ']]'
        return {
          from: hit.from + 2,
          options: current.current.files
            .filter((f) => f.kind === 'note' && !f.deleted)
            .map((f) => ({
              label: stem(f.path),
              type: 'text',
              apply: stem(f.path) + (close ? '' : ']]'),
            })),
        }
      }
      if (tag)
        return {
          from: tag.from,
          options: current.current.tags.map((t) => ({ label: '#' + t, type: 'keyword' })),
        }
      return null
    }
    const handleFiles = (e: ClipboardEvent | DragEvent) => {
      const data = 'clipboardData' in e ? e.clipboardData : e.dataTransfer
      const files = Array.from(data?.files ?? [])
      if (!files.length) return false
      e.preventDefault()
      current.current.attach(files)
      return true
    }
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: lines(current.current.text),
        extensions: [
          EditorView.lineWrapping,
          drawSelection(),
          history(),
          highlightSpecialChars(),
          bracketMatching(),
          yamlFrontmatter({
            content: markdown({ base: markdownLanguage, extensions: [GFM], codeLanguages: languages }),
          }),
          syntaxHighlighting(defaultHighlightStyle),
          placeholder('Start writing, or type [[ to link a note…'),
          autocompletion({ override: [complete] }),
          EditorView.contentAttributes.of({
            'aria-label': 'Markdown editor',
            spellcheck: 'true',
            autocapitalize: 'sentences',
          }),
          mode.current.of(current.current.livePreview ? live : []),
          keymap.of([
            { key: 'Mod-b', run: (v) => format(v, 1) },
            { key: 'Mod-i', run: (v) => format(v, 2) },
            { key: 'Mod-u', run: (v) => format(v, 3) },
            ...completionKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab,
          ]),
          EditorView.domEventHandlers({
            drop: handleFiles,
            paste: handleFiles,
            click(event, v) {
              if (
                !event.metaKey &&
                !event.ctrlKey &&
                !(event.target instanceof Element && event.target.closest('.live-Link'))
              )
                return false
              const pos = v.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos == null) return false
              const line = v.state.doc.lineAt(pos)
              for (const m of line.text.matchAll(/\[\[([^\]]+)\]\]/g)) {
                if (pos >= line.from + m.index && pos <= line.from + m.index + m[0].length) {
                  const ref = reference(m[1])
                  if (ref) current.current.follow(ref)
                  return true
                }
              }
              return false
            },
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(Transaction.remote)))
              current.current.change(
                u.state.doc.toString().replace(/\n/g, ending(current.current.text)),
              )
          }),
        ],
      }),
    })
    // Keyboard users can page through a long note without moving the editing caret.
    v.scrollDOM.tabIndex = 0
    v.scrollDOM.setAttribute('role', 'group')
    v.scrollDOM.setAttribute('aria-label', 'Scroll note')
    view.current = v
    return () => {
      v.destroy()
      view.current = null
    }
  }, [props.file.id])
  useLayoutEffect(() => {
    const v = view.current
    if (v) v.dispatch({ effects: mode.current.reconfigure(props.livePreview ? live : []) })
  }, [props.livePreview])
  useLayoutEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== lines(props.text))
      v.dispatch({
        changes: { from: 0, to: v.state.doc.length, insert: lines(props.text) },
        annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
      })
  }, [props.text])
  return (
    <div className={'editor ' + (props.livePreview ? 'live' : 'source')}>
      <div className="editorTools">
        <div
          role="toolbar"
          aria-label="Formatting"
          className="formatbar"
          onMouseDown={(e) => e.preventDefault()}
        >
          <IconButton label="Undo" onClick={() => view.current && undo(view.current)}>
            <Undo2 />
          </IconButton>
          <IconButton label="Redo" onClick={() => view.current && redo(view.current)}>
            <Redo2 />
          </IconButton>
          {actions.map(([name, Icon], i) => (
            <IconButton
              label={name}
              key={name}
              className={[0, 5, 10].includes(i) ? 'divided' : ''}
              onClick={() => view.current && format(view.current, i)}
            >
              <Icon />
            </IconButton>
          ))}
          <IconButton label="Attach files" onClick={() => props.attach()}>
            <Paperclip />
          </IconButton>
        </div>
        <button
          type="button"
          className="finishTyping"
          aria-label="Done typing"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => view.current?.scrollDOM.focus({ preventScroll: true })}
        >
          Done
        </button>
      </div>
      <div ref={host} className="editor-host" />
    </div>
  )
}
