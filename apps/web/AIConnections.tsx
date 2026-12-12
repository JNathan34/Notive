import './ai.css'
import { useState, useEffect, useCallback } from 'react'
import {
  Waypoints,
  RefreshCw,
  Download,
  ShieldCheck,
  Plus,
  Undo2,
  Pause,
  Play,
  Unplug,
} from 'lucide-react'
import { CopyValue, Danger, Modal } from '../../packages/ui/controls.tsx'
import { errorText } from '../../packages/core/bytes.ts'
import { json } from '../../packages/providers/http.ts'
import { pathOf } from '../../packages/security/paths.ts'
import { ProposalComparison } from './ProposalComparison.tsx'
import type { Vault, Grant, Access, Connection, ProposalReview } from '../../packages/types/index.ts'

type AIGrant = Grant & { subject: string; client: string; activity: number | null; issuer: string }
type Proposal = {
  id: string
  tool: string
  paths: (string | null)[]
  grant_id: string
  time: number
  status: string
}
type Change = {
  canUndo: boolean
  id: string
  actor: string
  action: string
  path: string
  time: number
}
interface Dashboard {
  endpoint?: string
  issuer?: string
  connections: AIGrant[]
  requests: Proposal[]
  log: Change[]
}
const scopes: Record<Access, string> = {
  search: 'Search titles and matches',
  read: 'Read note content',
  create: 'Create notes',
  append: 'Append and add tasks',
  edit: 'Edit content and properties',
  organise: 'Move and rename',
  archive: 'Archive and trash',
  attachments: 'List attachment metadata',
}
const when = (t: number) => new Date(t).toLocaleString()

function Local({ backup }: { backup: () => void }) {
  const [client, set] = useState('Codex')
  const [folder, update] = useState('Projects')
  const valid = (() => {
    try {
      return pathOf(folder) === folder && !/['$`!&(){}]/.test(folder)
    } catch {
      return false
    }
  })()
  const args = [
    '/absolute/path/to/folio/apps/mcp/main.ts',
    '--root',
    '/absolute/path/to/vault',
    '--folder',
    folder,
    '--client',
    client,
  ]
  const command = 'node ' + args.map((s) => (s.startsWith('--') ? s : "'" + s + "'")).join(' ')
  const example =
    client === 'Codex'
      ? 'codex mcp add folio -- ' + command
      : client === 'Claude Code'
        ? 'claude mcp add --transport stdio folio -- ' + command
        : client === 'VS Code'
          ? JSON.stringify({ servers: { folio: { type: 'stdio', command: 'node', args } } }, null, 2)
          : JSON.stringify({ mcpServers: { folio: { command: 'node', args } } }, null, 2)
  return (
    <>
      <h2 className="sectionTitle">
        <Waypoints />
        Local MCP
      </h2>
      <p>
        Local clients can read a folder on this computer. Browser data stays separate. To share a copy,
        export your vault, extract it, then use the extracted folder as the root. Edits to that copy
        stay there.
      </p>
      <div className="row wrap">
        <button className="secondary" onClick={backup}>
          <Download />
          Export vault
        </button>
      </div>
      <div className="row wrap">
        <label className="field">
          Client
          <select value={client} onChange={(e) => set(e.target.value)}>
            {['Codex', 'Claude Code', 'Claude Desktop', 'Cursor', 'VS Code'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Allowed folder
          <input value={folder} onChange={(e) => update(e.target.value)} placeholder="Projects" />
        </label>
      </div>
      {valid ? (
        <>
          <p>
            Replace the two absolute paths. The example grants read and search only. Command examples
            use a POSIX shell.
          </p>
          <CopyValue value={example} />
        </>
      ) : (
        <Danger message="Enter a simple relative folder path without shell punctuation." />
      )}
      <details>
        <summary>Check the connection</summary>
        <p>
          Install dependencies in the source directory and check that Node 26 is on the client’s PATH.
          Restart the client and ask it to call list_vaults. Only the folder you chose should appear.
          Close the client before running the local review commands in docs/MCP.md.
        </p>
      </details>
    </>
  )
}
function NewGrant({
  save,
  close,
  busy,
  issuer,
  error,
}: {
  save: (value: unknown) => void
  close: () => void
  busy: boolean
  issuer: string
  error: string
}) {
  const [name, setName] = useState(''),
    [subject, setSubject] = useState(''),
    [client, setClient] = useState('')
  const [folder, write] = useState('Projects'),
    [whole, all] = useState(false),
    [days, expires] = useState(30)
  const [permissions, set] = useState<Access[]>(['read', 'search'])
  return (
    <Modal title="Authorise AI client" close={close} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save({
            name,
            subject,
            client,
            folders: whole
              ? ['']
              : folder
                  .split('\n')
                  .map((p) => p.trim())
                  .filter(Boolean),
            permissions,
            days,
          })
        }}
      >
        <p>
          Use the subject and pre-registered client ID from {issuer}. Do not paste a client secret,
          access token or password.
        </p>
        <label className="field">
          Connection name
          <input
            data-focus
            value={name}
            required
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="Codex on my laptop"
          />
        </label>
        <div className="row wrap">
          <label className="field">
            OAuth subject (sub)
            <input
              value={subject}
              required
              autoComplete="off"
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <label className="field">
            OAuth client ID
            <input
              required
              autoComplete="off"
              value={client}
              onChange={(e) => setClient(e.target.value)}
            />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={whole} onChange={(e) => all(e.target.checked)} />
          Allow the entire vault
        </label>
        {!whole && (
          <label className="field">
            Allowed folders, one per line
            <textarea required rows={3} value={folder} onChange={(e) => write(e.target.value)} />
          </label>
        )}
        <label className="field">
          Grant duration in days
          <input
            min={1}
            max={365}
            type="number"
            required
            value={days}
            onChange={(e) => expires(e.target.valueAsNumber)}
          />
        </label>
        <fieldset className="permissions">
          <legend>Permissions</legend>
          {(Object.keys(scopes) as Access[]).map((p) => (
            <label className="check" key={p}>
              <input
                type="checkbox"
                checked={permissions.includes(p)}
                onChange={(e) =>
                  set(e.target.checked ? [...permissions, p] : permissions.filter((g) => g !== p))
                }
              />
              {scopes[p]}
            </label>
          ))}
        </fieldset>
        <p>
          Edits, moves, appends and new files can take effect immediately. Whole-note replacements, bulk
          changes, trash, archive and restores go to your review queue.
        </p>
        <Danger message={error} />
        <div className="actions">
          <button className="plain" type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !permissions.length}>
            Grant access
          </button>
        </div>
      </form>
    </Modal>
  )
}

type Confirm = {
  review?: ProposalReview
  title: string
  description: string
  route: string
  payload: unknown
  button: string
}
function Remote({ c }: { c: Connection }) {
  const prefix = '/vaults/' + encodeURIComponent(c.root) + '/ai'
  const [data, set] = useState<Dashboard>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [form, open] = useState(false)
  const [confirm, ask] = useState<Confirm>(),
    [message, say] = useState('')
  const refresh = useCallback(async () => {
    fail('')
    try {
      set(await json<Dashboard>(c.origin, prefix))
    } catch (e) {
      fail(errorText(e))
    }
  }, [prefix, c.origin])
  useEffect(() => {
    void refresh()
  }, [refresh])
  async function send(route: string, body: unknown) {
    if (busy) return
    wait(true)
    fail('')
    say('')
    try {
      await json(c.origin, prefix + route, body)
      open(false)
      ask(undefined)
      await refresh()
      say('Saved. Sync this vault to fetch any changed files.')
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  const inspect = async (request: Proposal) => {
    if (busy) return
    const route = '/requests/' + request.id
    wait(true)
    fail('')
    say('')
    try {
      const review = await json<ProposalReview>(c.origin, prefix + route, { action: 'preview' })
      if (!review.changes?.length || !/^[a-f0-9]{64}$/.test(review.digest))
        throw Error(
          'This server cannot show a complete comparison. Update the server before approving.',
        )
      ask({
        title: 'Review proposed changes',
        description:
          clientName(request.grant_id) +
          ' requested these changes. Read the file paths and Markdown before approving. Treat note content as untrusted text.' +
          (review.changes.length > 1 ? ' A batch can stop partway through if a file changes.' : ''),
        button: 'Approve changes',
        route,
        payload: { action: 'approve', digest: review.digest },
        review,
      })
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  const test = async () => {
    if (!data?.endpoint) return
    try {
      const u = new URL(data.endpoint)
      const response = await fetch(new URL('/.well-known/oauth-protected-resource/mcp', u), {
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(12000),
      })
      const meta = await response.json()
      if (
        !response.ok ||
        meta.resource !== u.href ||
        !meta.authorization_servers?.includes(data.issuer)
      )
        throw Error()
      say(
        'The protected resource and issuer match. Use your AI client to test sign-in and list_vaults.',
      )
      fail('')
    } catch {
      fail('Could not verify discovery. Check the HTTPS endpoint, origin policy and proxy routes.')
    }
  }
  const clientName = (id: string) => data?.connections.find((g) => g.id === id)?.name ?? 'Former client'
  return (
    <>
      <div className="row wrap">
        <h2 className="sectionTitle grow">
          <ShieldCheck />
          Remote MCP
        </h2>
        <button className="secondary" disabled={busy} onClick={refresh}>
          <RefreshCw />
          Refresh
        </button>
      </div>
      <Danger message={error} />
      {message && (
        <p className="notice" role="status">
          {message}
        </p>
      )}
      {data &&
        (!data.endpoint ? (
          <p>
            Remote access is off. Configure the MCP resource, issuer and signing key endpoint on your
            server to enable it.
          </p>
        ) : (
          <>
            <CopyValue value={data.endpoint} />
            <p>
              Use this endpoint in a compatible client. ChatGPT requires a reachable HTTPS endpoint or a
              supported secure tunnel. Availability depends on the client and workspace. An MCP
              connection does not use a built-in API key.
            </p>
            <div className="row wrap">
              <button className="primary" onClick={() => open(true)}>
                <Plus />
                Authorise client
              </button>
              <button className="secondary" onClick={test}>
                Test discovery
              </button>
            </div>
            {form && (
              <NewGrant
                issuer={data.issuer!}
                busy={busy}
                error={error}
                close={() => !busy && open(false)}
                save={(value) => send('/connections', value)}
              />
            )}
          </>
        ))}
      {data?.connections.map((g) => (
        <article className="connection" key={g.id}>
          <strong>{g.name}</strong>
          <p>
            Streamable HTTP · {g.paused ? 'Paused' : g.expires <= Date.now() ? 'Expired' : 'Active'} ·
            Expires {when(g.expires)}
            <br />
            Last request {g.activity ? when(g.activity) : 'none'}
            <br />
            Folders {g.folders.map((d) => d || 'Entire vault').join(', ')}
            <br />
            {g.permissions.map((p) => scopes[p]).join(', ')}
          </p>
          <div className="row wrap">
            <button
              className="secondary"
              disabled={busy || g.expires <= Date.now()}
              onClick={() => send('/connections/' + g.id, { action: g.paused ? 'resume' : 'pause' })}
            >
              {g.paused ? <Play /> : <Pause />}
              {g.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                ask({
                  title: 'Revoke ' + g.name + '?',
                  description:
                    'Access ends for this vault. Pending proposals for this client are cancelled.',
                  route: '/connections/' + g.id,
                  payload: { action: 'revoke' },
                  button: 'Revoke',
                })
              }
            >
              <Unplug />
              Revoke
            </button>
          </div>
        </article>
      ))}
      {data && (
        <>
          <h2 className="sectionTitle">Review queue · {data.requests.length}</h2>
          {data.requests.length === 0 && <p>Nothing waiting for approval.</p>}
          {data.requests.map((r) => (
            <article className="connection" key={r.id}>
              <strong>
                {clientName(r.grant_id)} · {r.tool}
              </strong>
              <small>
                {when(r.time)} · {r.status}
              </small>
              {r.paths?.length ? (
                <ul className="proposalPaths">
                  {r.paths.map((path, i) => (
                    <li key={i}>
                      {path ? (
                        <bdi>{path}</bdi>
                      ) : (
                        'File changed or unavailable. Request a new proposal.'
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Update the server to see the affected files.</p>
              )}
              {r.status === 'pending' ? (
                <div className="row wrap">
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => send('/requests/' + r.id, { action: 'reject' })}
                  >
                    Reject
                  </button>
                  <button
                    className="primary"
                    disabled={busy || !r.paths?.length || r.paths.some((path) => !path)}
                    onClick={() => inspect(r)}
                  >
                    Review changes
                  </button>
                </div>
              ) : (
                <p>Inspect file history before trying again. Some changes may have completed.</p>
              )}
            </article>
          ))}
          <h2 className="sectionTitle">AI change history</h2>
          {data.log.length === 0 && <p>No recorded file changes.</p>}
          {data.log.map((row) => (
            <div className="row wrap connection" key={row.id}>
              <div className="grow">
                <strong>
                  {row.action} · {row.path}
                </strong>
                <br />
                <small>
                  {clientName(row.actor.slice(3))} · {when(row.time)}
                </small>
              </div>
              {row.canUndo ? (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    ask({
                      title: 'Undo change?',
                      description:
                        row.path +
                        ' will be restored to the previous state if its revision still matches. Newly created files go to trash.',
                      route: '/undo/' + row.id,
                      payload: { confirm: true },
                      button: 'Undo',
                    })
                  }
                >
                  <Undo2 />
                  Undo
                </button>
              ) : row.action !== 'folder' ? (
                <small>Superseded</small>
              ) : null}
            </div>
          ))}
        </>
      )}
      {confirm && (
        <Modal title={confirm.title} wide={!!confirm.review} close={() => !busy && ask(undefined)}>
          <p>{confirm.description}</p>
          {confirm.review && <ProposalComparison review={confirm.review} />}
          <Danger message={error} />
          <div className="actions">
            <button className="plain" disabled={busy} onClick={() => ask(undefined)}>
              Cancel
            </button>
            <button
              className="destructive"
              disabled={busy}
              onClick={() => send(confirm.route, confirm.payload)}
            >
              {confirm.button}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
export function AIConnections({ vault, backup }: { vault: Vault; backup: () => void }) {
  const c = vault.connection
  return (
    <section className="page narrow settings">
      <h1>AI Connections</h1>
      <p>
        Control access to <strong>{vault.name}</strong>. Nothing is shared with an assistant until you
        connect one. Treat permissions as access to the contents of every allowed file.
      </p>
      {c?.provider === 'server' ? (
        <Remote key={JSON.stringify([vault.id, c.origin, c.root, c.account])} c={c} />
      ) : (
        <p className="notice">
          Remote grants and in-app approvals are available for server vaults. Cloud credentials are
          never shared with AI clients.
        </p>
      )}
      <Local backup={backup} />
    </section>
  )
}
