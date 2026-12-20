# Release roadmap

Notive 0.1.0 is available for private evaluation. The [public website and offline-capable web app](CLOUDFLARE.md) are live. See [release evidence](RELEASE.md) for what has already passed and the [original plan](PLAN.md) for the initial order of work.

## Before widening the storage preview

1. Keep the shared account and cloud service, isolated Cloudflare test site and private server separate. The test site has separate registrations for all three services. Rehearse recovery with disposable data and verify revocation and access restrictions.
2. Review the [public](CLOUD.md#public-service-results) and [isolated](CLOUD.md#isolated-service-results) file checks for Dropbox App Folder, Google Drive `drive.file` and personal OneDrive. The separate work or school attempt required administrator approval. Continue file checks only in an organisation that allows Notive. The two test clients used one PC. Repeat on distinct devices and verify consent and restrictions, external changes, conflicts, partial transfers, refresh, reconnect, revocation and migration. A restricted tenant must stay restricted. Release only the combinations that pass.
3. Test each approved provider on Windows and Android using the external browser. Check interrupted consent, account mismatch, cancellation, invalid or replayed proofs and reconnection after revocation.
4. Confirm callback redaction, rate limits, data retention, restore drills, monitoring, incident ownership, service quotas and a compatible pause and recovery plan. Review privacy and support wording with the owner. Watch Dropbox’s development count and obtain owner approval before submitting an external review.

## Before distributing native apps

- Test the Windows ARM64 installer on the owner's laptop when requested. Check a signed installer and payload on both Windows architectures, including the default browser, real clipboard, multiple displays, interruption and rollback.
- Repeat the emulator’s Android document and theme cases on a Galaxy and a Pixel. Include real system pickers, keyboard resizing, rotation, large text, TalkBack, offline process death, queued transfers and restart. Review the upload key and store listing separately.
- Check independent backups on a copy of a realistic vault. Confirm free space, Unicode and case-sensitive path behaviour. Repeat the [browser quota drill](VALIDATION.md#storage-pressure-and-unsaved-drafts) on target hardware. Check physical storage exhaustion, manual recovery after eviction, screen readers and keyboard navigation.
- Recheck package and image advisories. Verify third-party notices, licence obligations, signed checksums, the [signed update path](UPDATES.md) and the owner-approved distribution channel. No software licence or public build has been approved.

## Operator and client coverage

- Repeat the [Docker recovery drill](HOSTING.md#backup-and-restore-drill) on the chosen private server, including available space, filesystem semantics, a stopped-volume restore, network isolation and rollback. Test a power interruption on expendable hardware. Do not reuse an existing service's port or volume.
- Verify any external OIDC issuer and the exact intended MCP client independently. The SDK and Codex tests cover the scoped local and HTTPS transports with synthetic identities. Other clients require their own consent, audience, revocation, approval and undo checks.
- Profile the [benchmark](BENCHMARKS.md) on low-memory devices with real rendering and representative disposable files. Measure import and export peaks, full indexing, battery use and long history before setting resource limits.
- Continue refining keyboard and touch access to graph and canvas. Preserve unrecognised Markdown, malformed imports and unfamiliar frontmatter in recoverable source form.

## Optional design work

**Built-in assistant and semantic retrieval.** Keep disabled by default and independent from MCP, storage and search. A future provider module should advertise whether it runs locally or sends content remotely. A user chooses vault, folders, operation and excerpts. Show the destination, fields, attachments, exact payload, storage implications and possible cost before each external transfer. Never upload a vault or create external embeddings implicitly. Do not infer API credits from an AI subscription. Store credentials in an OS or server secret store. Scope any derived index per vault and provide a way to purge it. Treat results as untrusted suggestions, preview changes and apply through ordinary revision checks, approval and undo.

**Encrypted vaults.** Require independent design review and audited cryptographic libraries, platform-backed key storage, a documented offline recovery method and a successful restore rehearsal. Ciphertext cannot be opened as ordinary Markdown. A remote service cannot index or expose encrypted content through MCP without explicit decryption authority. Keep readable Markdown as the default. No encrypted-vault mode is implemented.

**Extensions.** Begin with a declarative manifest containing a stable extension ID, API range, version, package integrity, view and command descriptors and an explicit capability list. Run any later code in an isolated process or sandbox without ambient filesystem, DOM, credentials or network access. The host validates every authorized message, path and payload, budgets resources, maintains a revocable per-vault grant and requests fresh consent for updates that expand permissions. Require signed packages, compatibility tests, safe rollback and a global disable switch. Imported Obsidian community code remains inert. No community runtime is enabled.
