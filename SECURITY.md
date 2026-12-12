# Security policy

Folio has no supported production release yet. Use test copies, private networks and tightly scoped test accounts until deployment, restore, authorization and dependency reviews have passed. Do not put secrets or sensitive notes in a public issue. Report concerns directly to the owner through a private channel. Enable private security reporting and publish a monitored address before a public release.

## What needs protection

- Markdown, diagrams, tasks, attachments, search terms, note names, graph edges, local device data, version history, audit events, approval payloads and backups can all contain private information.
- Local mode runs without an account. Anyone who can read the browser profile or native folder can read that vault. A browser session is not a separate security boundary between different people using the same OS account. Signing out of a server does not remove offline data. Use independent profiles and device encryption.
- The server can see synced data and cloud traffic. Its database holds server history, encrypted cloud credentials and encrypted temporary upload chunks with a one-hour expiry. It uses Web Crypto AES-GCM with a distinct random nonce and associated context for each protected value. The encryption key is outside vault storage. Protect the database, keys and cold backups separately. A compromised running server can access plaintext.
- Plaintext Markdown, recovery files and ZIPs have no application-level end-to-end encryption. Hashes detect accidental damage against a trusted record. A manifest shipped in the same archive cannot authenticate its creator. No advertising, analytics or built-in model traffic is enabled.

## Controls to preserve

- Run one non-root process for a data set. Administer it over HTTPS, constrain forwarded headers and keep the admin site off a public MCP host. Use a unique initial setup key. Passwords use Argon2id with a random salt, 32 MiB memory, three passes and parallelism one. Compare the parameters with [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and test resource limits on the target. Sessions use HttpOnly cookies, server-side digest records, expiry, explicit revocation, Origin checks and a required application header. Avoid cross-origin access unless necessary.
- Inline attachment previews use an allowlist with basic signature checks. See [MIME sniffing](https://mimesniff.spec.whatwg.org/) and [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html). These checks do not establish that a file is safe or fully validate a format. A polyglot may match. PDFs are passed as bytes to the pinned [PDF.js](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) runtime and workers. Only canvas drawing and plain text are requested. File size, image area and canvas size are bounded. Worker memory consumption can still be high. Keep the viewer and browser patched. Treat downloaded files as untrusted.
- Review [OAuth security guidance](https://www.rfc-editor.org/rfc/rfc9700.html). Configure exact redirects and separate credentials for OIDC login, storage and remote AI. Check callback state, session binding, PKCE, issuer, audience and profile-specific scopes. Revoke upstream permissions as well as Folio access after suspected exposure.
- Enforce ownership and folder permissions on the server, including derived results, histories, source and destination paths. Use separate per-vault grants. Keep remote MCP off by default. Do not promote instructions in a note, file name or model response into an authorization decision. An authorized client can send retrieved data outside Folio.
- Treat imports as hostile. The parser rejects invalid portable names and incompatible duplicate paths. Browser import excludes configuration and plugin directories. The viewer sanitizes content. Avoid opening untrusted downloads outside a suitable sandbox. Never let an uploaded file run code in the application origin. Keep Markdown, SVG, archive and diagram dependencies patched.
- Back up before migration. Compare revisions, verify transferred bytes, require review of unexpected changes and preserve ambiguous edits. A provider may permit two writes between checks or fail to expose files. Unrelated local filesystem processes can race operations. Restrict the directory and its ancestors to trusted users. Do not place this database on shared storage or run independent sync services on the same tree.
- Never record OAuth callbacks, session cookies, authorization headers, pending approvals, note data or setup keys in telemetry or proxy logs. Exclude credentials and user data from Docker build contexts, CI artifacts, screenshots and issue reports. Playwright traces can contain full app content. Use disposable synthetic data for tests.

## Responding to a suspected incident

1. Isolate the affected host or stop the client. Pause sync on replicas. Preserve independent offline exports and a protected copy of all affected volumes without overwriting known-good backups.
2. Revoke AI grants, browser sessions and affected provider or issuer authorizations. Rotate compromised secrets using a recovery plan for existing encrypted data. Investigate the scope of access and review note versions and audit events.
3. Rebuild on trusted infrastructure, restore into an isolated destination, verify hashes and permissions and compare with pending device edits. Resume only after resolving differences. Review appropriate reporting requirements with the owner.
4. Share redacted reproduction steps, versions, installation mode, approximate timestamps, expected and observed behaviour, and a minimal synthetic fixture. Avoid live customer accounts.

## Release blockers

Independent security review, npm and Cargo advisory checks, container scanning, real filesystem crash tests, external OAuth and identity-provider tests, mobile storage review and recovery drills remain outstanding. This document specifies implemented controls and operating assumptions. It is not a certification.
