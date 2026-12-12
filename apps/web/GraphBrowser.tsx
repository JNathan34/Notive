import { useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  ExternalLink,
  FileQuestion,
} from 'lucide-react'
import type { Network, Vertex } from '../../packages/graph/index.ts'
import { fold } from '../../packages/security/paths.ts'
import { neighboursByDirection, countLabel } from '../../packages/graph/browse.ts'
import { IconButton, Modal } from '../../packages/ui/controls.tsx'

type Mode = 'all' | 'incoming' | 'outgoing'
const size = 12
export function GraphBrowser({
  data,
  focus,
  close,
  choose,
  reveal,
}: {
  data: Network
  focus: string
  close: () => void
  choose: (n: Vertex) => void
  reveal: (n: Vertex) => void
}) {
  const [trail, visit] = useState([focus])
  const [mode, list] = useState<Mode>('all')
  const [query, search] = useState('')
  const [start, offset] = useState(0)
  const pane = useRef<HTMLHeadingElement>(null)
  const picked = trail.at(-1)
  const selected = useMemo(
    () => data.nodes.find((n) => n.id === picked) ?? data.nodes[0],
    [data, picked],
  )
  const links = useMemo(() => neighboursByDirection(data, selected), [data, selected])
  const choices = mode === 'all' ? data.nodes : links[mode]
  const hits = useMemo(() => {
    const term = fold(query.trim())
    return term ? choices.filter((n) => fold(n.path).includes(term)) : choices
  }, [query, choices])
  const lower = start < hits.length ? start : 0
  const change = (m: Mode) => {
    offset(0)
    list(m)
    search('')
  }
  const inspect = (next: string[]) => {
    visit(next)
    change('all')
    requestAnimationFrame(() => {
      pane.current?.focus()
      pane.current?.scrollIntoView({ block: 'nearest' })
    })
  }
  return (
    <Modal title="Browse graph" close={close} wide>
      {selected ? (
        <section className="browseGraph">
          <div className="row">
            {trail.length > 1 && (
              <IconButton label="Previous node" onClick={() => inspect(trail.slice(0, -1))}>
                <ArrowLeft />
              </IconButton>
            )}
            <h3 className="grow" tabIndex={-1} ref={pane}>
              {selected.path}
            </h3>
          </div>
          <div className="row wrap">
            <button
              className="secondary"
              onClick={() => {
                close()
                reveal(selected)
              }}
            >
              <Crosshair />
              Show on graph
            </button>
            <button
              className="primary"
              onClick={() => {
                close()
                choose(selected)
              }}
            >
              {selected.missing ? <FileQuestion /> : <ExternalLink />}
              {selected.missing ? 'Resolve link' : 'Open file'}
            </button>
          </div>
          <div className="row wrap browseModes" role="group" aria-label="Relationships in this view">
            {(
              [
                ['all', 'All nodes', data.nodes.length],
                ['incoming', 'Links here', links.incoming.length],
                ['outgoing', 'Links from here', links.outgoing.length],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                className="plain"
                aria-pressed={mode === key}
                onClick={() => change(key)}
              >
                {label} · {count}
              </button>
            ))}
          </div>
          <input
            type="search"
            aria-label="Filter graph list"
            data-focus
            placeholder="Filter by name or folder…"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              offset(0)
            }}
          />
          <div className="browseRows" key={lower + '-' + mode + '-' + picked}>
            {hits.slice(lower, lower + size).map((n) => (
              <button
                key={n.id}
                className="plain"
                aria-current={n === selected ? 'true' : undefined}
                title={n === selected ? 'Show on graph' : 'Browse connections'}
                onClick={() => {
                  if (n !== selected) inspect([...trail.slice(-39), n.id])
                  else {
                    close()
                    reveal(n)
                  }
                }}
              >
                <span>{n.path}</span>
                <small>{n.missing ? 'Unresolved' : countLabel(n.degree, 'link')}</small>
              </button>
            ))}
            {!hits.length && (
              <p>
                {query
                  ? 'No matching nodes.'
                  : 'No links in this direction for the current graph filters.'}
              </p>
            )}
          </div>
          <div className="row">
            <small role="status" className="grow">
              {hits.length
                ? lower + 1 + '–' + Math.min(lower + size, hits.length) + ' of ' + hits.length
                : '0 nodes'}
            </small>
            <IconButton
              label="Previous nodes"
              disabled={lower === 0}
              onClick={() => offset(lower - size)}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              label="Next nodes"
              disabled={lower + size >= hits.length}
              onClick={() => offset(lower + size)}
            >
              <ChevronRight />
            </IconButton>
          </div>
        </section>
      ) : (
        <p>No nodes match the current graph filters.</p>
      )}
    </Modal>
  )
}
