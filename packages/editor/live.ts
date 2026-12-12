import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type EditorView,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { Range } from '@codemirror/state'
import { taskOf } from '../core/markdown.ts'
import { toggleTask } from '../core/actions.ts'

class Checkbox extends WidgetType {
  pos: number
  checked: boolean
  constructor(pos: number, checked: boolean) {
    super()
    this.pos = pos
    this.checked = checked
  }
  override eq(other: Checkbox) {
    return other.pos === this.pos && other.checked === this.checked
  }
  override toDOM(view: EditorView) {
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.checked = this.checked
    el.setAttribute('aria-label', 'Toggle task')
    el.onmousedown = (e) => e.preventDefault()
    el.onchange = () => {
      const { doc } = view.state,
        line = doc.lineAt(this.pos)
      const task = taskOf(
        doc.sliceString(this.pos + 3, line.to).trim(),
        this.checked,
        this.pos - line.from,
      )
      try {
        // Include the neighbour when recurring so reopening and completing the
        // same task cannot duplicate its already scheduled next occurrence.
        const end = task.repeat && line.number < doc.lines ? doc.line(line.number + 1).to : line.to
        const source = doc.sliceString(line.from, end)
        view.dispatch({
          changes: { from: line.from, to: end, insert: toggleTask(source, task) },
          userEvent: 'input',
        })
      } catch {
        el.checked = this.checked
        view.dispatch({ selection: { anchor: this.pos } })
        view.focus()
      }
    }
    return el
  }
}
function decorate(view: EditorView) {
  const ranges: Range<Decoration>[] = [],
    state = view.state
  const selection = state.selection.main
  for (const { from, to } of view.visibleRanges)
    syntaxTree(state).iterate({
      from,
      to,
      enter(n) {
        const line = state.doc.lineAt(n.from)
        const active =
          view.hasFocus && selection.from <= state.doc.lineAt(n.to).to && selection.to >= line.from
        if (/^(ATXHeading|SetextHeading)/.test(n.name)) {
          ranges.push(Decoration.line({ class: 'live-heading h' + n.name.at(-1) }).range(line.from))
        }
        if (n.name === 'Blockquote')
          ranges.push(Decoration.line({ class: 'live-quote' }).range(line.from))
        if (n.name === 'TaskMarker' && !active) {
          const start = /^[-*+]\s$/.test(state.sliceDoc(Math.max(line.from, n.from - 2), n.from))
            ? n.from - 2
            : n.from
          ranges.push(
            Decoration.replace({
              widget: new Checkbox(n.from, state.sliceDoc(n.from + 1, n.from + 2) !== ' '),
            }).range(start, n.to),
          )
          return false
        }
        if (
          n.name === 'Link' &&
          !active &&
          n.from > line.from &&
          state.sliceDoc(n.from - 1, n.from) === '[' &&
          state.sliceDoc(n.to, n.to + 1) === ']'
        ) {
          const offset = state.sliceDoc(n.from, n.to).indexOf('|')
          const start = offset >= 0 ? n.from + offset + 1 : n.from + 1
          if (start < n.to - 1) {
            ranges.push(Decoration.replace({}).range(n.from - 1, start))
            ranges.push(Decoration.replace({}).range(n.to - 1, n.to + 1))
          }
        }
        if (
          ['StrongEmphasis', 'Emphasis', 'Strikethrough', 'InlineCode', 'Link', 'TaskMarker'].includes(
            n.name,
          ) &&
          n.from < n.to
        )
          ranges.push(Decoration.mark({ class: 'live-' + n.name }).range(n.from, n.to))
        if (
          !active &&
          ['HeaderMark', 'EmphasisMark', 'StrikethroughMark'].includes(n.name) &&
          n.to > n.from
        ) {
          const space = n.name === 'HeaderMark' && state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0
          ranges.push(Decoration.replace({}).range(n.from, n.to + space))
        }
      },
    })
  return Decoration.set(ranges, true)
}
export const live = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = decorate(view)
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        u.focusChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state)
      )
        this.decorations = decorate(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)
