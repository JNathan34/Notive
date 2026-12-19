# Private HTTP API

## Hosted passkey accounts

On the shared service, `GET /availability.json` describes the accounts and storage choices before sign-in. A `storage` value of `local` means no hosted provider connection is offered. With `broker`, request `GET /api/v1/setup` to obtain the enabled provider names. The private test origin also requires a review cookie in a browser. Read both endpoints fresh. A network error leaves availability unknown.

The [hosted account service](CLOUDFLARE.md#passkey-accounts) adds the following routes under `/api/v1/auth` on Cloudflare. They are separate from the Node contract in [OpenAPI](openapi.json). A browser sends the matching HTTPS origin, a secure cookie, JSON request bodies and `X-Folio-Client: 1`. No account operation needs a note or vault body.

| Route                    | Purpose                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| GET `/profile`           | Signed-in status and, for the current user only, account details, passkey references and available storage.                    |
| POST `/passkey/start`    | Begin `create` with a display name, `login`, `add` for the current account or `recover` with a one-use code.                   |
| POST `/passkey/finish`   | Verify a single-use browser challenge with [WebAuthn](https://simplewebauthn.dev/docs/packages/server) and rotate the session. |
| POST `/profile/name`     | Change the current account’s display name.                                                                                     |
| POST `/passkey/recovery` | Create a one-use recovery code and invalidate its predecessor.                                                                 |
| POST `/passkey/remove`   | Remove a selected passkey if another remains. Revoke other sessions.                                                           |

Only a browser on the service origin can perform passkey or name changes. The account ID must match the signed-in user. `/auth/device/start` accepts `provider: "account"` on a service supporting hosted profiles. When `expectedUser` is supplied, a different account cannot approve the request. The app receives the signed-in profile and a time-limited app session. `/auth/logout`, `/auth/revoke-all` and confirmed browser-only `/auth/delete` use the same directory. See [service code](../cloudflare/src/passkeys.ts) and [local browser tests](../cloudflare/check-accounts.mjs).

## Device sessions in API 1.3.0

The server contract is versioned separately from the 0.1.0 application. The [complete schema](openapi.json) covers Node. The [Cloudflare broker](CLOUDFLARE.md) implements the hosted account, device and provider subset. A static or portable edition has no API.

| HTTPS operation under `/api/v1/auth/device` | Caller and result                                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST `/start`                               | The native app requests one storage provider. It keeps the polling proof in memory, displays an eight-digit code and sends only the ticket in the browser link fragment. |
| POST `/details`                             | The same-origin system browser resolves the unexpired ticket and displays the target and account for owner review.                                                       |
| POST `/approve`                             | An authenticated browser approves the intended account with the matching code. Four wrong codes invalidate the request.                                                  |
| POST `/poll`                                | The originating app proves possession, cancels or receives a single-use result. An approved session is bound to the exact app origin and lasts 12 hours.                 |

A pending request expires after ten minutes. Node keeps pending tickets in memory. The Workers backend persists pending state with expiry. Native API calls omit cookies and use an origin-bound bearer session over HTTPS. The Windows and Android wrappers use OS-protected storage. A browser cannot replace its owner cookie with that bearer value. Grant administration, user changes and approval remain browser-only. The app receives no provider refresh token. See [device routes](../apps/server/device.ts) and [pairing exercise](../scripts/check-pairing.mjs).

## Account binding in API 1.2.0

Cloud vault discovery, creation, disconnect and all nested file, transfer and history routes now require `X-Folio-Account`. Use the lowercase hexadecimal SHA-256 digest of the UTF-8 string `<provider>:<account>` from the broker. Include the broker's `link` in `X-Folio-Link` when available. These are additional consistency checks. Session authentication and ownership remain mandatory. A missing account assertion returns 428, a different account returns 403. Keep pending local data and reopen the current app before retrying with the original account. The server rejects interrupted authorization redirects from older builds. Start sign-in again.

This is the private interface used by the Notive web app. Source of truth for inputs is the Zod schemas in [server modules](../apps/server). Breaking wire changes require a new versioned prefix, migration notes, client tests and an explicit compatibility period. Paths below are relative to `/api/v1`. Use HTTPS off loopback. Never place credentials in query parameters.

## Machine-readable contract

Open [openapi.json](openapi.json) for the 67 versioned operations, including the two optional identity-provider redirects. The 65 operations registered without OIDC still include unlinking an identity after a local password check. Each operator should configure at most the origins required for their clients.

[The generator](../apps/server/openapi.ts) uses [Zod input conversion](https://zod.dev/json-schema#io) with the [runtime validators](../apps/server/inputs.ts) and emits [OpenAPI 3.1.2](https://spec.openapis.org/oas/v3.1.2.html). Use `npm run openapi -- --write` to regenerate after an intentional change. Use `npm run openapi -- --check` to compare the checked-in document with the current model. The Node integration test captures [Fastify route registrations](https://fastify.dev/docs/latest/Reference/Hooks/#onroute) with and without OIDC and compares the method and path sets.

The schema describes inputs before normalization. Path containment, account binding, scopes, revision pairs, cursor validity, quotas, recent authentication and approvals require runtime checks. Some status, audit, backup, account and AI results have an open object schema. Expect additional fields. The optional callback routes validate state and consume redirects in a browser. The MCP protocol and unversioned monitoring routes are separate. A provider can reject operations not supported by its reported capabilities.

## Calling convention

Use a browser session with `credentials: "include"` and `X-Folio-Client: 1`. Every app API request, including GET, requires that header except redirect callbacks and CORS preflights. Requests with an Origin must match the configured allowlist. Every private route checks authentication and then ownership. Send JSON as `application/json` unless exchanging file bytes. Route-specific validation rejects unknown input fields on mutation objects. Do not interpret an inaccessible resource as a deletion.

A minimal example from an authenticated same-origin app follows. The selected server vault must belong to the current user. Keep both IDs and revisions from responses.

```js
async function request(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch('/api/v1' + path, {
    credentials: 'include',
    method,
    headers: {
      'X-Folio-Client': '1',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const value = await response.json()
  if (!response.ok) throw Error(value.message || 'Request failed')
  return value
}
const account = await request('/auth/account')
const result = await request('/vaults/' + account.vaults[0].id + '/search?q=folder%3AProjects&limit=10')
```

Default request limit 4 MiB. Sync file writes allow 96 MiB and remote MCP allows 512 KiB. Default rate limit 900 requests per minute per IP with smaller budgets on authentication, vault creation, backups and MCP. Clients must handle 429 and respect Retry-After. Errors use HTTP codes with `{"error":412,"message":"Revision changed. Fetch the note again."}`. 400 indicates invalid input, 401 sign-in, 403 insufficient permission, 404 unavailable, 409 or 412 conflicting state, 410 expired change cursor, 413 size cap, 415 unsupported content, 507 storage full. Retry transient 5xx errors with bounded exponential backoff. Do not automatically retry a stale mutation against a newer revision. OAuth redirects, health and MCP use their respective response conventions.

## Sessions and provider sign-in

| Method and path                         | Request or result                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/setup`                            | Setup state, signed-in user ID if present, configured provider names and hosted availability.                                         |
| POST `/setup`                           | Initial `username`, `password` and operator `key`. Establishes a session.                                                             |
| POST `/auth/login`                      | `username` and `password`.                                                                                                            |
| POST `/auth/logout`, `/auth/revoke-all` | End one or all sessions.                                                                                                              |
| GET `/auth/account`                     | Current identity, connected providers, owned vaults and recent-authentication expiry.                                                 |
| POST `/auth/password`                   | `account`, current `password` and `next` password.                                                                                    |
| POST `/auth/delete`                     | See [account confirmation schema](../apps/server/accounts.ts). Requires the exact ownership set and local successor where applicable. |
| POST `/auth/oidc/authorize`             | Mode `login` or `link` with password for linking. Returns authorization URL. GET `/auth/oidc/callback` finishes in the same browser.  |
| POST `/auth/oidc/unlink`                | Current password.                                                                                                                     |
| POST `/cloud/:kind/authorize`           | Exact `returnOrigin`, optional `renew` and `purpose` of `vault` or `backup`. Returns account binding or redirect URL.                 |
| GET `/cloud/:kind/callback`             | Provider redirect with code and one-time browser-bound state.                                                                         |
| POST `/cloud/:kind/disconnect`          | Removes the current user's stored connection and disables matching cloud backup jobs.                                                 |
| GET or POST `/cloud/:kind/vaults`       | List accessible provider roots or create one with `name`.                                                                             |
| GET `/status`                           | Authenticated operational summary.                                                                                                    |

Provider identifiers are `dropbox`, `google` and `onedrive`. Local server vault discovery uses GET `/vaults`. Create a fresh server vault with POST `/vaults` and a `name`. Server-vault creation requires a local account.

## Server vault resources

Prefix all routes in this table with `/vaults/:key`, where `key` is the server vault UUID. Paginated lists take `offset` (default 0) and `limit` (default 50, maximum 100) and return `items` and nullable `nextOffset`. Note descriptions include `vaultId`, `id`, `path`, `revision`, `size`, `modified` and `source`.

| Operation                                  | Result or input                                                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| GET `/settings`                            | Name, ID, primary location, format and retention.                                                           |
| GET `/notes`, `/folders` or `/attachments` | Paginated active entries. Non-Markdown entries include canvas files.                                        |
| GET `/notes/:target`                       | Note description and text.                                                                                  |
| POST `/notes`                              | Create-only `path` and `text`.                                                                              |
| PUT `/notes/:target`                       | `expectedRevision` and `text`. The JSON endpoints allow up to 1,000,000 text code units.                    |
| GET `/search`                              | Query `q` up to 512 characters plus pagination.                                                             |
| GET `/graph`                               | Paginated note records with up to 500 outgoing destinations each.                                           |
| GET `/audit`                               | Paginated change events.                                                                                    |
| GET or POST `/backups`                     | List backup records and status or create a snapshot with an empty object.                                   |
| GET `/backups/:target`                     | Verified ZIP bytes.                                                                                         |
| POST `/backups/:target/restore`            | New vault `name`. Creates a separate vault and returns its identity.                                        |
| GET or POST `/backups/destinations`        | List targets or configure `provider`, `account` and `enabled`.                                              |
| POST `/backups/:target/copy`               | `provider` and `account` for a verified one-time copy.                                                      |
| GET `/ai`                                  | Endpoint, issuer, connections, at most 100 review records and 50 recent AI changes.                         |
| POST `/ai/connections`                     | `name`, `subject`, `client`, `folders`, `permissions` and `days`. [Grant validation](../apps/mcp/grants.ts) |
| POST `/ai/connections/:target`             | `action` of `pause`, `resume` or `revoke`.                                                                  |
| POST `/ai/requests/:target`                | Owner `action` of `preview`, `reject` or `approve`. Approval requires the preview's `digest`.               |
| POST `/ai/undo/:target`                    | `confirm` set to true, subject to revision checks.                                                          |

## Common storage protocol

Prefix with `/vaults/:key` or `/cloud/:kind/vaults/:key`. Encode each opaque identifier as a path segment. A sync file reference is `{id, path, rev, modified, size, hash?}`. Size is in bytes, timestamps are Unix milliseconds and the optional hash is lowercase SHA-256. The REST field `revision` corresponds to sync `rev`. Operations use a stable unique `operation` key for retry. Filesystem mutations persist receipts. Cloud ambiguity is reconciled by checking identity, revision and content on a fresh listing.

| Method and path    | Semantics                                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET `/health`      | Account binding, capabilities and quota when available.                                                                                                                                                      |
| POST `/sync/list`  | Optional opaque `cursor`. Provider pages are gathered before return. Current server aggregate limit 60,000 files. Verify `complete`, `incremental`, `removed`, paths, identities and cursor before applying. |
| POST `/sync/read`  | `file` reference. Response octet stream plus `X-Content-SHA256`.                                                                                                                                             |
| PUT `/sync/write`  | Query `path` and `operation` plus both `id` and `rev` for replacement. Octet-stream body and `X-Content-SHA256` required. Omit both revision fields for creation.                                            |
| POST `/sync/move`  | `file`, new `path` and `operation`.                                                                                                                                                                          |
| POST `/sync/trash` | `file` and `operation`. Recoverable providers only.                                                                                                                                                          |
| POST `/folders`    | Relative `path`.                                                                                                                                                                                             |
| POST `/history`    | `file` reference. 405 when unsupported.                                                                                                                                                                      |

The transport contract is in [sync routes](../apps/server/sync-routes.ts) and [provider interfaces](../packages/providers/index.ts). Each operation checks server-side scope. Client-side preflight, mass-change review, conflict resolution and copy verification remain necessary. Direct API calls bypass those user interface prompts.

## Other routes

Unversioned `/livez`, `/readyz` and `/version` are for monitoring. Remote MCP uses bearer authorization at `/mcp`, with protected-resource discovery at `/.well-known/oauth-protected-resource/mcp` and its root alias. Consult [MCP](MCP.md). No administrative session is accepted as an MCP bearer credential.

## Resumable transfers

The same vault prefixes accept files of 4–96 MiB through these additional routes. Send standard session headers on every request. The current HTTP client chooses this protocol for large files and uses direct write for smaller files.

1. POST `/transfers` with `{path,operation,size,hash,id?,rev?}`. Send both provider fields for replacement. A retry with identical inputs returns the same live transfer UUID and `received` array of zero-based chunk numbers.
2. PUT `/transfers/:token/:part` with octet-stream bytes, `X-Content-SHA256` and exactly 2 MiB per part except the last. Each acknowledgement includes the part number. The first accepted part is immutable. Skip acknowledged parts on resume.
3. POST `/transfers/:token/finish` with the original object. The server rechecks identity and permissions, decrypts and verifies the complete file, then calls the guarded provider write. A lost final reply requires reconciliation through the sync engine before retry.
4. Stopping a transfer retains the browser's queued changes. The same owner, account, vault, operation and revision can resume within one hour. Expired sessions return 409 and a fresh session can be created. Temporary encrypted bytes are removed on success, detected corruption, account removal, matching provider disconnection or expiry cleanup. SQLite free pages and cold snapshots may retain old ciphertext.

See [the client](../packages/providers/upload.ts) and [the staging service](../apps/server/uploads.ts). The server reserves at most 192 MiB per account owner and 1 GiB across owners. It admits at most two concurrent final assemblies. Files are still buffered for publication. Provider-side sessions are separate and may restart after a failure.

## Owner review in private API 1.1.0

R5 changes the pre-release approval contract. Update both applications together. The base remains `/api/v1`. The queue at `GET /vaults/:key/ai` returns server-resolved `paths` for each request. A null path means the requested revision is no longer available. The queue does not return raw proposed bodies. Audit rows include `canUndo` from the file registry. Undo performs a fresh revision check against the actual file.

1. Use the owner's session, same-origin rules and client header for `POST /vaults/:key/ai/requests/:target`. Send `{"action":"preview"}`. The server verifies the current grant, scope, tool and revisions. It returns `changes` and a SHA-256 `digest`. Each item has `action` and `path`, plus `destination`, `before` or `after` where applicable. Treat these as untrusted text. The comparison budget counts original bytes and replacement UTF-16 code units together up to 4,194,304. Ask for smaller changes if it is exceeded.
2. Present the complete comparison. Only after the owner explicitly approves, send `{"action":"approve","digest":"<returned digest>"}`. The server recomputes the comparison and checks the requested revisions again. The digest binds the review to the proposal and does not grant permission. A missing digest fails validation. On a mismatch or stale revision, check history before requesting a new proposal.
3. Send `{"action":"reject"}` to decline a pending proposal without applying it. MCP credentials do not authorize these routes.
