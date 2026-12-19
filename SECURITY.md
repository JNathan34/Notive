# Security policy

## Reporting a problem

Notive 0.1.0 is a private review build. No production release has a security support commitment. Report a suspected disclosure, unsafe write or authentication problem directly to the repository owner through the private channel used to arrange access. Give the build, affected component, approximate time and a synthetic reproduction. Leave out names of private files, real host paths, login URLs with parameters, tokens, keys and traces. Do not use an issue form for a security incident. The owner needs a monitored reporting address and disclosure process before wider release.

## Where data goes

The [public site](docs/CLOUDFLARE.md) currently delivers static files only. Cloudflare receives normal website requests. Local notes stay in the device profile unless the user exports them or chooses an external connection. The public site runs no OAuth callback, account database or hosted synchronisation. The private [Docker server](docs/HOSTING.md) and optional [Cloudflare broker](docs/CLOUDFLARE.md) have different trust boundaries. Use disposable data for evaluation.

- A server or enabled broker can read content and provider traffic it processes. Provider credentials and transfer parts use authenticated encryption at rest. Protect the key separately from the database and backups. If the key is lost, keep local edits and verified copies, then plan reconnection and restaging. Replacing a key alone cannot decrypt earlier records.
- The [passkey service](docs/CLOUDFLARE.md#passkey-accounts) verifies browser origin, relying party, challenge, user verification and account binding. A recovery code can replace every passkey. Treat it like a password, store it securely and never share it. If an entry is removed on the server, remove it in your passkey manager as well.
- Native approval uses the system browser. Compare the displayed service, account and code before approving. A pairing link or code is sensitive. Windows uses Credential Manager and Android protects its session with Keystore. Do not send codes through support messages. Revoke sessions if a device is lost.
- Keep the external identity provider, storage provider and MCP permissions independent. A local client or web app does not need an AI service. A client approved to read content can forward it elsewhere.

## What needs protection

- Markdown, diagrams, tasks, attachments, search terms, note names, graph edges, local device data, version history, audit events, approval payloads and backups can all contain private information.
- Local mode runs without an account. Anyone who can read the browser profile or native folder can read that vault. A browser session is not a separate security boundary between different people using the same OS account. Signing out of a server does not remove offline data. Use independent profiles and device encryption.
- The server can see synced data and cloud traffic. Its database holds server history, encrypted cloud credentials and encrypted temporary upload chunks with a one-hour expiry. It uses Web Crypto AES-GCM with a distinct random nonce and associated context for each protected value. The encryption key is outside vault storage. Protect the database, keys and cold backups separately. A compromised running server can access plaintext.
- Plaintext Markdown, recovery files and ZIPs have no application-level end-to-end encryption. Hashes detect accidental damage against a trusted record. A manifest shipped in the same archive cannot authenticate its creator. No advertising, analytics or built-in model traffic is enabled.

## Controls to preserve

- Run one non-root process for a data set. Administer it over HTTPS, constrain forwarded headers and keep the admin site off a public MCP host. Use a unique initial setup key. Passwords use Argon2id with a random salt, 32 MiB memory, three passes and parallelism one. Compare the parameters with [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and test resource limits on the target. Sessions use HttpOnly cookies, server-side digest records, expiry, explicit revocation, Origin checks and a required application header. Avoid cross-origin access unless necessary.
- Inline attachment previews use an allowlist with basic signature checks. See [MIME sniffing](https://mimesniff.spec.whatwg.org/) and [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html). These checks do not establish that a file is safe or fully validate a format. A polyglot may match. PDFs are passed as bytes to the pinned [PDF.js](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) runtime and workers. Only canvas drawing and plain text are requested. File size, image area and canvas size are bounded. Worker memory consumption can still be high. Keep the viewer and browser patched. Treat downloaded files as untrusted.
- Review [OAuth security guidance](https://www.rfc-editor.org/rfc/rfc9700.html). Configure exact redirects and separate credentials for OIDC login, storage and remote AI. Check callback state, session binding, PKCE, issuer, audience and profile-specific scopes. Revoke upstream permissions as well as Notive access after suspected exposure.
- Enforce ownership and folder permissions on the server, including derived results, histories, source and destination paths. Use separate per-vault grants. Keep remote MCP off by default. Do not promote instructions in a note, file name or model response into an authorization decision. An authorized client can send retrieved data outside Notive.
- Treat imports as hostile. The parser rejects invalid portable names and incompatible duplicate paths. Browser import excludes configuration and plugin directories. The viewer sanitizes content. Avoid opening untrusted downloads outside a suitable sandbox. Never let an uploaded file run code in the application origin. Keep Markdown, SVG, archive and diagram dependencies patched.
- Back up before migration. Compare revisions, verify transferred bytes, require review of unexpected changes and preserve ambiguous edits. A provider may permit two writes between checks or fail to expose files. Unrelated local filesystem processes can race operations. Restrict the directory and its ancestors to trusted users. Do not place this database on shared storage or run independent sync services on the same tree.
- Never record OAuth callbacks, session cookies, authorization headers, pending approvals, note data or setup keys in telemetry or proxy logs. Exclude credentials and user data from Docker build contexts, CI artifacts, screenshots and issue reports. Playwright traces can contain full app content. Use disposable synthetic data for tests.

## Responding to a suspected incident

1. Isolate the affected host or stop the client. Pause sync on replicas. Preserve independent offline exports and a protected copy of all affected volumes without overwriting known-good backups.
2. Revoke AI grants, browser sessions and affected provider or issuer authorizations. Rotate compromised secrets using a recovery plan for existing encrypted data. Investigate the scope of access and review note versions and audit events.
3. Rebuild on trusted infrastructure, restore into an isolated destination, verify hashes and permissions and compare with pending device edits. Resume only after resolving differences. Review appropriate reporting requirements with the owner.
4. Share redacted reproduction steps, versions, installation mode, approximate timestamps, expected and observed behaviour, and a minimal synthetic fixture. Avoid live customer accounts.

## Release blockers

See the [evidence log](PROGRESS.md), [dependency record](docs/DEPENDENCIES.md) and [release checklist](docs/RELEASE.md). The review exercised Node, filesystem recovery, restricted Docker, the Windows keyring, Android emulator storage and synthetic provider failures. Remaining work includes independent security review, image scanning, sudden power loss on target filesystems, external identity and provider tests, physical devices and a clean recovery rehearsal on each production target. Recheck advisories and third-party terms at each distribution decision. No security certification is claimed.
