import { useEffect, useState } from 'react'
import { BookOpen, ChevronRight } from 'lucide-react'
import { Modal } from '../../packages/ui/controls.tsx'
import { brand } from '../../packages/ui/brand.ts'
import { nativeShell } from '../../packages/providers/shell.ts'

function Notices({ close }: { close: () => void }) {
  const [sections, show] = useState<string[]>([])
  const [index, select] = useState(0)
  const [error, failed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const response = await fetch('/notices.txt', { credentials: 'omit', signal: controller.signal })
      if (!response.ok) throw Error()
      const body = await response.text()
      if (!body.startsWith(brand.name + ' · Third-party notices')) throw Error()
      const [base, android] = body.split('\n\nAndroid runtime licences\n\n')
      const parts = base.split('\n\n────────────\n\n')
      if (android) parts.push('Android runtime licences\n\n' + android)
      show(parts)
    })().catch(() => {
      if (!controller.signal.aborted) failed(true)
    })
    return () => controller.abort()
  }, [])
  return (
    <Modal title="Third-party notices" close={close} wide>
      {error ? (
        <p role="alert">
          Couldn’t read the bundled notices. Check the installation or the copy in your review package.
        </p>
      ) : !sections.length ? (
        <p role="status">Opening notices…</p>
      ) : (
        <>
          <label className="field">
            Component
            <select value={index} onChange={(e) => select(Number(e.currentTarget.value))}>
              {sections.map((text, i) => (
                <option key={i} value={i}>
                  {i === 0 ? 'Overview' : text.split('\n', 1)[0]}
                </option>
              ))}
            </select>
          </label>
          <pre
            className="diff notices"
            role="region"
            aria-label="Licence text"
            tabIndex={0}
            key={index}
          >
            {sections[index]}
          </pre>
        </>
      )}
    </Modal>
  )
}
export function About() {
  const [notices, open] = useState(false)
  return (
    <>
      <h2 className="sectionTitle">About {brand.name}</h2>
      <p>Version {import.meta.env.NOTIVE_VERSION} · Private preview</p>
      <p>
        Keep a separate export of each vault before updating. A local vault is available only in this
        app or browser profile.
      </p>
      <div className="row wrap">
        {!nativeShell() && import.meta.env.PROD && (
          <a className="secondary" href="/welcome/help/" target="_blank" rel="noopener noreferrer">
            <BookOpen /> User guide
          </a>
        )}
        <button
          className="secondary"
          onClick={(event) => {
            // WebKit does not focus a button activated with a pointer.
            event.currentTarget.focus({ preventScroll: true })
            open(true)
          }}
        >
          Third-party notices <ChevronRight />
        </button>
      </div>
      {notices && <Notices close={() => open(false)} />}
    </>
  )
}
