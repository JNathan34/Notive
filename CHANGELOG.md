# Change log

## Shared web service · 20 December 2026

- Offer [Windows x64, Windows ARM64 and Android test builds](https://notive.plexpoint.uk/welcome/download/) without an account. Each file has a signed update record and checksum. The original installer bytes are unchanged.
- Enabled Google Drive, OneDrive and Dropbox alongside passkey accounts. Checked [each public sign-in and storage connection](docs/CLOUD.md#public-service-results) using new trial vaults.
- Offer configured providers from Account and explain when connections create profiles or add a sign-in method. Microsoft now prompts for an account. Only an explicit reconnect reuses a previous server address.
- Explain how to handle [work or school restrictions](docs/CLOUD.md#work-or-school-onedrive) on OneDrive. After a refused storage sign-in, clear only the matching pending attempt. Show provider guidance and let the user review permissions before retrying.
- Show the light graph in the website gallery and correct the label for a single reviewed sync operation.

## 0.1.0 · Private build 3 · 20 December 2026

- Check individual storage choices against the configured service. Allow a new status check without leaving the app and keep cloud connection details separate from private-server diagnostics.
- Follow content revisions in Google Drive, handle the Dropbox root marker, and support conditional content uploads with OneDrive’s app-folder permission. Keep stale updates blocked. Report incomplete metadata without revealing filenames.
- Add a passkey-preserving deployment for provider setup and a read-only [pre-activation check](docs/CLOUDFLARE.md#preparing-registrations-before-the-first-key). The account-only snapshot preceded production activation.
- Ship private Windows and Android update records signed for the exact build 3 packages. Exercise x64 and Android upgrades and both fresh offline Docker installations.
- Preserve public passkey sign-in while staging the three independent client pairs.
- Record real file checks on all three personal accounts using the private service. Check [remaining limitations](docs/CLOUD.md#isolated-service-results) before relying on a connection.

## 0.1.0 · Private build 2 · 19 December 2026

- Added optional passkey accounts with recovery, device pairing and session controls on the public website. Notes stay local until the user chooses a connection.
- Added per-provider availability, retry controls and Drive privacy information. Provisioned a separate access-controlled Google test integration. Public access was off in build 2.
- Matched the Windows title bar and controls to the active screen and theme. Added a signed update feed, manual checks, optional daily reminders and offline package verification for Windows and Android.
- Verified the Android review upgrade in an emulator and both Linux packages on separate offline Docker engines. Refreshed the installer checksums and operator handbook.

## 0.1.0 · Private review · 12 December 2026

- Fixed recovery when several notes cannot be saved. The warning explains a full storage quota, identifies a different affected file and lets you save a separate copy of every pending draft. [Recovery steps](docs/GUIDE.md#when-a-save-fails).
- Added **Done** beside the formatting controls so phone users can get back to navigation while typing in landscape. Kept the note tappable in short split-screen windows.
- Rebranded Folio as Notive using the supplied artwork and colours. Existing profile, storage and vault identifiers are retained. Added a [website](https://notive.plexpoint.uk/), [offline app](https://notive.plexpoint.uk/app/), real screenshots, a sample notebook and built-in notices. The first website snapshot supported local storage only.
- Fixed first-load offline chunks, WebKit attachment storage, selected-file contrast, long tab lists and keyboard access to the editor. Installed-app tests cover offline edits, independent ZIP restore, update deferral and resuming a queue after compatibility errors.
- Added private Windows x64 and ARM64 installers, an Android review APK, an unsigned Android bundle and two optional portable packages. See [platform evidence](docs/RELEASE.md) before installing. No public installers, automatic updater or store release.
- Fixed a delay where typing a new search and immediately clicking or pressing Enter could open a previous result. The command palette and full search now wait for a result matching the current query.
- Reduced ZIP transfer time for large vaults by reusing ranges and batching digest work. Import remains transactional, and export now shows separate packing and verification progress. Added [offline measurements](docs/BENCHMARKS.md#offline-zip-transfers-on-windows) and tests for interrupted transfers and failed verification.
- The Docker probe now requires a direct HTTP 200 from readiness. Failed test boots report health timing and exit codes without container output. Added 13 offline handbook chapters to the private review package.
- Fixed a sign-in race during password changes. Session creation now checks that the verified password is still current in the same transaction as the session write.
- Added account-bound native pairing, protected session storage, stale session rejection, safer folder and deletion checks, migration revalidation and resumed encrypted transfers. A separate Cloudflare broker was exercised locally with simulated providers. Hosted provider sign-in stays off.
- Added private offline Docker kits for Linux AMD64 and ARM64 with architecture-specific Compose files and ZimaOS templates. Added an offline sample and a [private download page](docs/RELEASE.md#offline-review-folder) that checks package bytes on the device. Reduced the two website illustrations by 61% and made their coordinates reproducible across both architectures.
- Added container restart, independent restore, failed migration and HTTPS checks. Verified scoped MCP reads, approval and undo with the SDK and Codex CLI. Added a separate owner browser check for stale approvals.
- Updated operator instructions, provider restrictions, OpenAPI, private packaging and checksums. Workflows are manual. See [compatibility and recovery](docs/RELEASE.md#compatibility-and-recovery) before changing versions.

## Earlier private development snapshots

### R5

- Added a server-generated comparison with affected paths and exact text. The private API requires a matching review digest for approval. Use the R5 web app and server together.
- Limited the owner queue to metadata and paths, added local `--preview` and removed undo controls on superseded revisions.
- Preserved section choices in merge history and kept both final paragraphs separate. Server setup and activity now identify the server by hostname.
- Added approval and conflict regressions, a live UI screenshot with synthetic data and a combined local application and repository package.

### R4

- Protected the local copy against stale results across pause, resume, disconnection, rebinding and failed attempts. Recheck queued deletions and stop sending further upload parts when an attempt expires.
- Added file identity checks while reading from the server filesystem and a common 512 KiB request limit for both MCP transports.
- Added Fastify tests for two signed-in replicas, SDK tests for streamed input and remote approval and a simulated Dropbox sign-in and transfer exercise.
- Packaged Git history alongside the source ZIP. Review the [validation record](docs/VALIDATION.md) for the test environment and remaining host checks.

### Earlier private snapshots

- Created the private TypeScript workspace, responsive PWA source and shared Markdown storage, indexing, graph and editing packages.
- Added local and selected-folder vaults, properties and link repair, verified archive import and export, history, planning, tasks, templates and JSON Canvas.
- Added queued offline sync with conflict drafts, guarded migration, large-file transfer resumption and opt-in server backup destinations.
- Added experimental Dropbox, Drive and OneDrive API connectors and a single-process server with password setup, optional OIDC, SQLite and guarded ordinary files.
- Added local and HTTP MCP transports, limited grants, owner review, audits and undo.
- Prepared container and Tauri recipes, test projects, private release checks and documentation.

No public version, signed desktop package, mobile binary, hosted service or permanent licence has been released. Consult [progress](PROGRESS.md) for verification status.
