import { Marked } from 'marked'
import footnotes from 'marked-footnote'
import DOMPurify from 'dompurify'
import { contentOf } from '../core/markdown.ts'
export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
function link(dest: string, label: string, wiki: boolean, embed: boolean) {
  if (!wiki && /^https?:\/\/|^mailto:/i.test(dest) && !embed)
    return `<a href="${escapeHtml(dest)}" target="_blank" rel="noreferrer noopener">${label}</a>`
  if (/^([a-z][\w+.-]*:|\/\/)/i.test(dest)) return escapeHtml(dest)
  return `<button type="button" class="wiki${embed ? ' embed' : ''}" data-note="${escapeHtml(dest)}" data-wiki="${wiki}">${label}</button>`
}
const markdown = new Marked(footnotes(), {
  gfm: true,
  renderer: {
    html({ text }) {
      return /^<\/?u>$/i.test(text) ? text : escapeHtml(text)
    },
    link({ href, tokens }) {
      return link(href, this.parser.parseInline(tokens), false, false)
    },
    image({ href, text }) {
      return link(href, escapeHtml(text || href), false, true)
    },
    checkbox({ checked }) {
      return '<input type="checkbox" aria-label="Toggle task" ' + (checked ? 'checked' : '') + '>'
    },
  },
  extensions: [
    {
      name: 'wiki',
      level: 'inline',
      start(src) {
        return src.search(/!?\[\[/)
      },
      tokenizer(src) {
        const m = /^(!?)\[\[([^\]\r\n]{1,2048})\]\]/.exec(src)
        if (m) return { type: 'wiki', raw: m[0], label: m[2], embed: !!m[1] }
      },
      renderer(token) {
        const [dest, ...labels] = (token.label as string).split('|')
        return link(dest, escapeHtml(labels.join('|') || dest), true, !!token.embed)
      },
    },
    {
      name: 'equation',
      level: 'inline',
      start(src) {
        return src.indexOf('$')
      },
      tokenizer(src) {
        const m = /^(\${1,2})(?!\s)([^$]{1,4096}?)\1(?!\d)/.exec(src)
        if (m) return { type: 'equation', raw: m[0], formula: m[2], display: m[1].length === 2 }
      },
      renderer(token) {
        return `<span class="equation" data-display="${token.display}">${escapeHtml(token.formula)}</span>`
      },
    },
  ],
})
export function safeRender(text: string) {
  const html = markdown.parse(contentOf(text), { async: false })
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['target', 'rel'],
    FORBID_TAGS: [
      'style',
      'iframe',
      'script',
      'object',
      'embed',
      'form',
      'img',
      'video',
      'audio',
      'svg',
      'math',
      'base',
      'meta',
      'link',
    ],
    FORBID_ATTR: ['style', 'src', 'srcset', 'formaction', 'autofocus', 'name'],
  })
}
