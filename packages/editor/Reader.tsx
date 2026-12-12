import { useEffect, useMemo, useRef } from 'react'
import { colourCode } from './languages.ts'
import { previewDiagram } from './diagrams.ts'
import { safeRender } from './render.ts'
import { reference, contentOf } from '../core/markdown.ts'
import { previewType } from '../security/preview.ts'
import { mediaType } from '../core/bytes.ts'
import type { Entry, Reference } from '../types/index.ts'
import { db } from '../storage/db.ts'

export function Reader({
  file,
  resolve,
  follow,
  toggle,
  fragment,
}: {
  file: Entry
  resolve: (r: Reference) => Entry[]
  follow: (r: Reference) => void
  toggle?: (i: number) => void
  fragment?: string
}) {
  const container = useRef<HTMLElement>(null)
  const html = useMemo(() => safeRender(file.text), [file.text])
  useEffect(() => {
    const root = container.current!,
      urls: string[] = []
    let current = true
    root.innerHTML = html
    for (const el of root.querySelectorAll<HTMLElement>('blockquote>p:first-child')) {
      const node = el.firstChild
      if (node?.nodeType !== Node.TEXT_NODE) continue
      const m = /^\[!(\w+)\][+-]?[ \t]*/.exec(node.textContent ?? '')
      if (!m) continue
      el.parentElement!.classList.add('callout')
      const content = node.textContent!.slice(m[0].length)
      const split = content.indexOf('\n')
      const title = split > 0 ? content.slice(0, split).trim() : ''
      node.textContent = split >= 0 ? content.slice(split + 1) : content
      const heading = document.createElement('strong')
      heading.textContent = m[1].toUpperCase() + (title ? ' · ' + title : '')
      el.prepend(heading)
    }
    root.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((el, i) => {
      el.disabled = !toggle
      el.onchange = () => {
        el.checked = !el.checked
        toggle?.(i)
      }
    })
    for (const el of root.querySelectorAll<HTMLButtonElement>('button[data-note]')) {
      const embed = el.classList.contains('embed')
      const ref = reference(el.dataset.note ?? '', el.dataset.wiki === 'true', embed)
      if (!ref) {
        el.disabled = true
        continue
      }
      const matches = resolve(ref)
      el.classList.toggle('unresolved', matches.length !== 1)
      el.title =
        matches.length === 1
          ? matches[0].path
          : matches.length
            ? 'Choose a matching file'
            : 'Create ' + ref.target
      el.onclick = () => follow(ref)
      if (!embed || matches.length !== 1) continue
      const target = matches[0]
      if (target.kind === 'note') {
        const p = document.createElement('span')
        p.textContent = contentOf(target.text).slice(0, 440)
        el.append(p)
      } else if (target.blob) {
        const mime = mediaType(target.path)
        if (!/^(image|video|audio)\//.test(mime)) continue
        void db
          .blob(file.vault, target.blob)
          .then(async (blob) => {
            const type = await previewType(target.path, blob)
            if (!current) return
            if (type !== mime) throw Error('Preview format mismatch')
            const url = URL.createObjectURL(blob.slice(0, blob.size, mime))
            urls.push(url)
            const elMedia = document.createElement(
              mime.startsWith('image/') ? 'img' : mime.startsWith('audio/') ? 'audio' : 'video',
            )
            if (elMedia instanceof HTMLImageElement) {
              elMedia.alt = el.textContent ?? target.path
              elMedia.loading = 'lazy'
            } else {
              elMedia.controls = true
              elMedia.preload = 'metadata'
            }
            elMedia.src = url
            el.before(elMedia)
          })
          .catch(() => {
            if (current) el.append(' · preview unavailable')
          })
      }
    }
    const cleanups: (() => void)[] = []
    for (const code of root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]')) {
      const name = /language-([\w-]+)/i.exec(code.className)?.[1]?.toLowerCase()
      if (name === 'mermaid' && cleanups.length < 4) cleanups.push(previewDiagram(code))
      else if (name)
        void colourCode(code, name).catch(() => {
          code.title = 'Syntax highlighting unavailable.'
        })
    }
    const equations = root.querySelectorAll<HTMLElement>('.equation')
    if (equations.length)
      void import('katex')
        .then(({ default: katex }) => {
          if (!current) return
          for (const e of equations)
            katex.render(e.textContent ?? '', e, {
              trust: false,
              strict: 'error',
              throwOnError: false,
              output: 'mathml',
              displayMode: e.dataset.display === 'true',
              maxExpand: 150,
              maxSize: 15,
            })
        })
        .catch(() => {
          if (current)
            root.setAttribute('aria-label', 'Math preview unavailable. Showing equations as text.')
        })
    if (fragment) {
      let dest = fragment
      try {
        dest = decodeURIComponent(fragment)
      } catch {
        /* Exact source may contain a literal percent sign. */
      }
      const block = dest.startsWith('^')
      const target = Array.from(
        root.querySelectorAll(block ? 'p,li,blockquote' : 'h1,h2,h3,h4,h5,h6'),
      ).find((el) =>
        block
          ? el.textContent?.trim().endsWith(dest)
          : el.textContent?.trim().toLowerCase() === dest.trim().toLowerCase(),
      )
      target?.scrollIntoView({ block: 'start' })
    }
    return () => {
      current = false
      cleanups.forEach((fn) => fn())
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [html, file.vault, fragment, resolve, follow, toggle])
  return <article className="prose" aria-label="Reading mode" ref={container} />
}
