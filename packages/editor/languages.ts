import { LanguageDescription } from '@codemirror/language'
import { classHighlighter, highlightCode } from '@lezer/highlight'

export const languages = [
  LanguageDescription.of({
    name: 'JavaScript',
    alias: ['js', 'jsx'],
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  }),
  LanguageDescription.of({
    name: 'TypeScript',
    alias: ['ts', 'tsx'],
    load: async () =>
      (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true }),
  }),
  LanguageDescription.of({
    name: 'Python',
    alias: ['py'],
    load: async () => (await import('@codemirror/lang-python')).python(),
  }),
  LanguageDescription.of({
    name: 'HTML',
    alias: ['htm'],
    load: async () => (await import('@codemirror/lang-html')).html(),
  }),
  LanguageDescription.of({
    name: 'CSS',
    load: async () => (await import('@codemirror/lang-css')).css(),
  }),
  LanguageDescription.of({
    name: 'JSON',
    load: async () => (await import('@codemirror/lang-json')).json(),
  }),
]
export async function colourCode(element: HTMLElement, name: string) {
  const text = element.textContent ?? ''
  if (!name || text.length > 100000) return
  const desc = LanguageDescription.matchLanguageName(languages, name, false)
  if (!desc) return
  const { language } = await desc.load()
  const fragment = document.createDocumentFragment()
  highlightCode(
    text,
    language.parser.parse(text),
    classHighlighter,
    (token, classes) => {
      if (!classes) {
        fragment.append(token)
        return
      }
      const span = document.createElement('span')
      span.className = classes
      span.textContent = token
      fragment.append(span)
    },
    () => fragment.append('\n'),
  )
  element.replaceChildren(fragment)
}
