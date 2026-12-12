import { useState, useEffect, useRef } from 'react'
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist'
import parserUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import rendererUrl from 'pdfjs-dist/build/pdf.renderer.min.mjs?url'
import runtimeUrl from 'pdfjs-dist/build/pdf.min.mjs?url'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { IconButton } from '../ui/controls.tsx'

type Runtime = typeof import('pdfjs-dist')
async function load() {
  // Vite emits these pinned package URLs as local assets. Never supply a
  // document URL or allow the PDF to choose a runtime, worker or resource base.
  const pdf: Runtime = await import(/* @vite-ignore */ runtimeUrl)
  pdf.GlobalWorkerOptions.workerSrc = parserUrl
  pdf.GlobalWorkerOptions.rendererSrc = rendererUrl
  return pdf
}

export function Pdf({ blob, name }: { blob: Blob; name: string }) {
  const [doc, open] = useState<PDFDocumentProxy>()
  const [issue, report] = useState('')
  const [number, go] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [width, resize] = useState(0)
  const [busy, wait] = useState(true)
  const [words, transcript] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let active = true,
      task: PDFDocumentLoadingTask | undefined
    const watchdog = window.setTimeout(() => {
      active = false
      report('This PDF took too long to open. Download the original to view it separately.')
      void task?.destroy().catch(() => {})
    }, 20000)
    async function start() {
      if (blob.size > 32 * 1024 * 1024) {
        report('Download this file to view PDFs over 32 MiB.')
        return
      }
      const runtime = await load()
      const data = new Uint8Array(await blob.arrayBuffer())
      if (!active) return
      task = runtime.getDocument({
        data,
        enableXfa: false,
        useWasm: false,
        useWorkerFetch: false,
        useSystemFonts: true,
        maxImageSize: 12 * 1024 * 1024,
        canvasMaxAreaInBytes: 32 * 1024 * 1024,
        disableAutoFetch: true,
        disableStream: true,
        stopAtErrors: true,
        verbosity: 0,
      })
      const result = await task.promise
      if (active) open(result)
    }
    void start()
      .catch((e) => {
        if (active)
          report(
            e?.name === 'PasswordException'
              ? 'Open this password-protected PDF in a trusted viewer.'
              : 'This PDF could not be previewed. Download the original to open it separately.',
          )
      })
      .finally(() => window.clearTimeout(watchdog))
    return () => {
      active = false
      window.clearTimeout(watchdog)
      void task?.destroy().catch(() => {})
    }
  }, [blob])
  useEffect(() => {
    if (!host.current) return
    const observer = new ResizeObserver(([entry]) => resize(Math.floor(entry.contentRect.width)))
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!doc || width < 1 || !surface.current) return
    const canvas = surface.current
    let active = true,
      job: RenderTask | undefined
    const watchdog = window.setTimeout(() => {
      active = false
      job?.cancel()
      wait(false)
      report('This page took too long to render. Try another page or download the original.')
    }, 20000)
    async function draw(pdf: PDFDocumentProxy) {
      wait(true)
      transcript('')
      report('')
      const page = await pdf.getPage(number)
      if (!active) return
      const base = page.getViewport({ scale: 1 })
      const w = Math.max(80, Math.min(1500, width - 12)) * zoom
      const h = (w * base.height) / base.width
      if (!(h > 0 && h < 12000)) throw Error('Unsupported page size')
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        2,
        8192 / Math.max(w, h),
        Math.sqrt(6000000 / (w * h)),
      )
      const viewport = page.getViewport({ scale: (w / base.width) * ratio })
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      canvas.style.width = w + 'px'
      canvas.style.height = h + 'px'
      const runtime = await load()
      if (!active) return
      // Show only the page painting and plain text. No viewer scripts, forms,
      // embedded file execution, links, annotation callbacks or document actions.
      job = page.render({ canvas, viewport, annotationMode: runtime.AnnotationMode.DISABLE })
      await job.promise
      if (!active) return
      window.clearTimeout(watchdog)
      wait(false)
      const text = await page.getTextContent().catch(() => undefined)
      if (!text || !active) return
      let value = ''
      for (const item of text.items) {
        if (!('str' in item)) continue
        value += item.str + (item.hasEOL ? '\n' : ' ')
        if (value.length > 80000) {
          value = value.slice(0, 80000) + '…'
          break
        }
      }
      transcript(value.trim())
      page.cleanup()
    }
    void draw(doc)
      .catch(() => {
        if (active) {
          wait(false)
          report('Could not render this page. Try a different page or download the original.')
        }
      })
      .finally(() => window.clearTimeout(watchdog))
    return () => {
      active = false
      window.clearTimeout(watchdog)
      job?.cancel()
    }
  }, [doc, width, zoom, number])
  return (
    <section className="pdfView" aria-label="PDF preview">
      {doc && (
        <div className="row wrap pdfTools">
          <IconButton
            label="Previous PDF page"
            disabled={number === 1}
            onClick={() => go((n) => n - 1)}
          >
            <ChevronLeft />
          </IconButton>
          <span aria-live="polite">
            Page {number} of {doc.numPages}
          </span>
          <IconButton
            label="Next PDF page"
            disabled={number === doc.numPages}
            onClick={() => go((n) => n + 1)}
          >
            <ChevronRight />
          </IconButton>
          <div className="grow" />
          <IconButton
            label="Zoom PDF out"
            disabled={zoom <= 0.5}
            onClick={() => setZoom((z) => z - 0.25)}
          >
            <ZoomOut />
          </IconButton>
          <button className="plain" onClick={() => setZoom(1)} title="Fit PDF to width">
            {zoom === 1 ? 'Fit' : Math.round(100 * zoom) + '%'}
          </button>
          <IconButton
            label="Zoom PDF in"
            disabled={zoom >= 2.5}
            onClick={() => setZoom((z) => z + 0.25)}
          >
            <ZoomIn />
          </IconButton>
        </div>
      )}
      {issue ? (
        <p className="warning" role="alert">
          {issue}
        </p>
      ) : (
        busy && <p role="status">Opening page…</p>
      )}
      <div className="pdfPage" ref={host} tabIndex={0} aria-label={'Page ' + number + ' of ' + name}>
        {/* Renderers may defer work for a display:none canvas. Keep it in layout while loading. */}
        <canvas ref={surface} aria-label={'PDF page ' + number} aria-busy={busy} hidden={!!issue} />
      </div>
      {words && (
        <details>
          <summary>Page text</summary>
          <pre>{words}</pre>
        </details>
      )}
    </section>
  )
}
