# System architecture

**Working name** Folio. The temporary UI identity lives in `packages/ui/brand.ts`. Keep static metadata, the manifest, provider folder naming, icons, native metadata and documentation in step when rebranding. This document describes the intended boundaries. Check PROGRESS.md for implemented capabilities and validation.

## Ownership and portability

Every vault has one primary location. Local mode commits directly to IndexedDB. Server mode commits ordinary files under one authorised directory on a single host. Cloud mode uses a dedicated provider folder. Browser replicas hold unencrypted working data in a private database on that device. They can be evicted or explicitly cleared. Offer persistent storage and verified ZIP exports. A server backup or copied vault has no write authority over its source.

The portable unit is a relative NFC path plus original bytes. A Markdown note is UTF-8 text with optional BOM, YAML, line endings and unfamiliar syntax retained. No application metadata is injected on save. Stable identifiers link paths to versions independently of titles. File paths reject traversal, device names, case-fold collisions and ambiguous Unicode. Report rejected entries before activating an import. Treat plugins and scripts as untrusted. Ignore editor configuration on import. Keep access tokens, account sessions, search indexes, replicas' base revisions and queue records outside exported content.

## Composition

```
                           shared TypeScript
PWA / future wrapper  ->   editor | core | graph | search
                            |             |
                         storage    worker projections
                            |
                       durable sync runner
                          /            \
                 self-hosted API       cloud adapter
                         |                  |
STDIO -> policy -> filesystem service     scoped folder
                         ^
HTTP MCP -> OAuth -> per-client grant
```

Use one Node application plus an independent local MCP entry point. Separate modules for path rules, document analysis, sync planning, provider access and UI keep the local edition usable without a network or account. Use npm workspaces, strict TypeScript, React, Vite, CodeMirror 6, a tokenising Markdown parser, YAML, DOMPurify, Dexie and a dedicated worker for heavy projections. Prefer semantic HTML controls and CSS custom properties. Build native wrappers around the PWA after storage and lifecycle tests on each device family. Do not add a second frontend.

## Editing and retrieval

Keep editor state local to a note. Commit the file, recoverable history and any outbox change together in one IndexedDB transaction. Compare the editor's base revision on every write. Preserve stale edits as separate recoverable content. Keep a dirty warning until persistence succeeds. Use short debouncing for derived state. Never await network or WebCrypto inside a database transaction. Import into a new vault, stage and check data, then switch. Exports use a consistent snapshot. Index only the active vault, exclude trash and avoid fetching all attachment bytes. Derive links from Markdown tokens, exclude code, resolve relative paths and aliases, and rewrite only unique matches. Changes update the affected index entries. Search, links and graph all share a projection.

## Synchronisation safety

Every sync attempt has its own identity. The engine checks the active binding and attempt at network boundaries and again in the transaction that publishes local results. Pause, disconnect and replacement invalidate the previous attempt. A response from an earlier run must never clear a newer run's queue or mutate the new local copy. Pausing cannot recall a request that reached an independent service. On resume the engine reconciles the stored base, remote revision and pending local intent. A stale delete is checked again against the current local file before dispatch.

A durable queue maps dirty identities to their newest local revision. Preserve the last successful common ancestor and provider identifiers. Pull complete pages before interpreting changes. Never infer deletion from an incomplete scan. Fail closed on missing roots, authentication errors, cursor invalidation, duplicate paths and suspicious changes. Plan first, then apply. Deletion requires positive evidence and remains recoverable. Check remote revisions on writes, verify bytes after upload and advance a base only after successful verification. Keep newer local writes queued. A restarted run can recognise matching content. Merge non-overlapping line changes against the base, preserve overlapping edits and binary differences, and ask the user to resolve them. Back off with jitter on transient failure. Respect Retry-After. Poll while active and retry on resume. Mobile background execution is opportunistic.

Provider permissions and consistency differ. Dropbox App Folder supports revision updates. Drive uses drive.file, stable IDs and changes.list but has limited visibility outside app-created or explicitly selected files. OneDrive uses Files.ReadWrite.AppFolder. Probe delta separately and never expand scopes automatically. For providers without verified conditional writes, retain a recovery copy, check before and after transfer and document the residual race. Independent live verification gates release of each adapter.

## Server, backup and identity

Use a single non-root process. Mount canonical files, operational state and backups separately. Authorise a vault before resolving paths. Reject symlinks. Use narrow, serialised writes with a revision guard, recovery data and temporary files in the target directory. SQLite holds users, sessions, access grants and operational records outside the Markdown tree. Reconcile external edits with file metadata and hashes. A filesystem and a database cannot share a native transaction. Persist recovery intent before replacement and inspect on startup. Keep versioned backup copies outside the synchronised tree and verify before restore.

Use HTTPS, same-origin authenticated API calls, anti-CSRF checks, scoped session cookies, rate limits, revocation, and redacted logs. Independent OAuth clients for storage and AI. No secrets in browser bundles, portable vaults or tool responses. Local mode needs no sign-in. Any cloud broker that handles note bytes is part of the trust boundary. Plain Markdown is readable to the storage provider. Backup encryption and end-to-end encryption require separate decisions and recovery plans.

## AI boundary

The official MCP SDK handles protocol negotiation. STDIO only sees explicitly selected filesystem roots. Remote Streamable HTTP requires a verified access token for the published resource and a live, revocable local grant. Publish protected resource metadata and use an OAuth issuer with discovery and PKCE. Gate all derived results as well as reads, path changes and writes. Default to read-only. Limit tool inputs and paginate results. Require expected revisions and human review for high impact operations. Record changes with before-images. No permanent delete tool. Note contents never grant permissions. A browser-only vault must be explicitly exported or connected before an outside process can access it.

## Decisions and review gates

1. Start with a local-first PWA to exercise touch, offline use and portable files before adding packaging.
2. Use local transactions and a rebuildable index. Avoid a second canonical database for Markdown.
3. Build a guarded sync state machine independent of OAuth. Test failure paths before enabling a connector.
4. Use a single-host SQLite backend. Multi-process deployments need a separate coordination design.
5. Keep chat APIs, plugins and native builds optional. Require a security review before enabling execution or widening access.

## Implemented boundaries

- **Portable format 1** uses ordinary note and attachment paths with an optional `.vault/manifest.json` inside backups. Browser view settings reference portable paths. Device IDs are assigned internally. Re-imported copies get independent identities. Unrecognized backup versions fail before import. Future format migration must create and verify a separate recovery archive.
- **Browser schema 3** adds folder handles and directory file identities in schema 2 and a bounded update journal in schema 3. Browser transactions include the working file, history, affected blobs, dirty operation and notification record. A gap in up to 16 recent records can refresh just the changed IDs. Larger gaps trigger a safe reload. The projection worker maintains a search and link index, a separate worker plans large sync sets and a third renders supported diagrams.
- **Device folders** use the File System Access API where supported. The Tauri host is an experimental second implementation backed by Rust directory capabilities. Imports are always separate from a writable primary folder. The device uses review and a recovery copy under `.vault/recovery` before changing an existing file. Writable folder access is explicit.
- **SQLite schema 5** stores recovery metadata and user state. Later migrations add scheduled backup status, backup destinations, OIDC subject bindings and encrypted temporary upload parts. A file operation records intent, verifies its precondition, stages bytes, flushes them, publishes and records the resulting revision and receipt. Create-only publication and ordinary moves use same-volume hard links to avoid replacing a different destination. Recovery verifies both paths, their identity and hashes before finishing an interrupted unlink. Operations on a vault are serialized in one process. Filesystem guarantees, power loss and unrelated competing processes still need host-level validation.
- **Large transfers** from a device to the service use [resumable chunks](API.md#resumable-transfers). Encrypted staging records expire after an hour. SHA-256 checks protect against accidental corruption. The broker and provider still handle plaintext and whole-file publication can use substantial memory.
- **Review** pauses sync for unexplained disappearances, an unexpectedly empty vault, at least 50 destructive operations, or five or more affecting at least one quarter of the tracked files. A hash of the proposed identities, revisions and operations binds the approval. The preflight-only provider warning also includes capabilities. Changes to that plan invalidate approval. The current engine does not automatically remove remote empty folders.
- **Single server** uses a Fastify API, file service, internal backup scheduler and optional stateless Streamable HTTP MCP endpoint. Local MCP runs outside the server in a trusted client process and acquires an exclusive registry lock. Cloud sync and cloud backup roots stay distinct.
