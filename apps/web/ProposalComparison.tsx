import type { ProposalReview, ReviewFile } from '../../packages/types/index.ts'

const verbs: Record<ReviewFile['action'], string> = {
  move: 'Move note',
  replace: 'Replace note',
  trash: 'Move to trash',
  restore: 'Restore earlier version',
  recover: 'Recover deleted note',
}

function Content({ title, text }: { title: string; text: string }) {
  const bidi = /[\u202a-\u202e\u2066-\u2069]/u.test(text)
  return (
    <div className="proposalText">
      <b>{title}</b>
      {bidi && (
        <p className="warning">
          This text uses invisible direction controls. They appear below as Unicode labels.
        </p>
      )}
      {text.length ? (
        <pre role="region" tabIndex={0} aria-label={title} className="diff" dir="auto">
          {text.replace(
            /[\u202a-\u202e\u2066-\u2069]/gu,
            (c) => '⟦U+' + c.charCodeAt(0).toString(16).toUpperCase() + '⟧',
          )}
        </pre>
      ) : (
        <p className="notice">Empty note</p>
      )}
    </div>
  )
}

export function ProposalComparison({ review }: { review: ProposalReview }) {
  return (
    <div className="proposalChanges">
      {review.changes.map((change, i) => (
        <section key={i}>
          <h3>
            {verbs[change.action]} · {i + 1} of {review.changes.length}
          </h3>
          <div className="proposalPath">
            <bdi>{change.path}</bdi>
          </div>
          {change.destination !== undefined && (
            <p>
              Move to{' '}
              <strong>
                <bdi>{change.destination}</bdi>
              </strong>
            </p>
          )}
          {change.action === 'trash' && (
            <p>This removes the note from the active vault. A recovery copy stays in history.</p>
          )}
          <div className="proposalColumns">
            {change.before !== undefined && <Content title="Current Markdown" text={change.before} />}
            {change.after !== undefined && <Content title="Proposed Markdown" text={change.after} />}
          </div>
        </section>
      ))}
    </div>
  )
}
