import DOMPurify from 'dompurify'

export function safeDiagram(raw: string) {
  if (/@import|@font-face|javascript:|url\s*\(\s*(?!#)/i.test(raw))
    throw Error('Remote resources disabled.')
  const svg = DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: false },
    FORBID_TAGS: [
      'foreignObject',
      'image',
      'script',
      'iframe',
      'video',
      'audio',
      'a',
      'use',
      'animate',
      'set',
      'animateMotion',
      'animateTransform',
    ],
    FORBID_ATTR: ['href', 'xlink:href', 'src', 'onload'],
  })
  if (!svg.startsWith('<svg') || !svg.includes('viewBox=')) throw Error('Invalid diagram.')
  return new Blob([svg], { type: 'image/svg+xml' })
}
export function previewDiagram(code: HTMLElement) {
  const source = code.textContent ?? ''
  const original = code.parentElement!
  const details = document.createElement('details'),
    summary = document.createElement('summary')
  const picture = document.createElement('img')
  picture.alt = 'Mermaid diagram. Open diagram source for text.'
  picture.className = 'diagram'
  let active = true,
    url = ''
  const unavailable = () => {
    if (!active) return
    const warning = document.createElement('small')
    warning.textContent = 'Diagram unavailable. Original source shown.'
    original.before(warning)
  }
  if (source.length > 16000) {
    unavailable()
    return () => {}
  }
  const worker = new Worker(new URL('./diagram.worker.ts', import.meta.url), { type: 'module' })
  const finish = () => {
    clearTimeout(timer)
    worker.terminate()
  }
  const timer = setTimeout(() => {
    finish()
    unavailable()
  }, 8000)
  worker.onmessage = ({ data }) => {
    finish()
    if (!active) return
    try {
      if (!data.svg) throw Error()
      url = URL.createObjectURL(safeDiagram(data.svg))
      picture.onload = () => {
        if (!active) return
        summary.textContent = 'Diagram source'
        original.before(picture, details)
        details.append(summary, original)
      }
      picture.onerror = unavailable
      picture.src = url
    } catch {
      unavailable()
    }
  }
  worker.onerror = () => {
    finish()
    unavailable()
  }
  worker.postMessage({ source, dark: document.documentElement.dataset.theme === 'dark' })
  return () => {
    active = false
    finish()
    if (url) URL.revokeObjectURL(url)
  }
}
