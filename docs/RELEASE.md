# Notive 0.1.0 release review

**20 December 2026 · test build 3.** [Open the website](https://notive.plexpoint.uk/) or [use the web app](https://notive.plexpoint.uk/app/). Optional passkey accounts are live. Local vaults stay in the browser. The shared service also offers Google Drive, OneDrive and Dropbox. Connected providers can sign you back in.

## Package inventory

The [public test builds](https://notive.plexpoint.uk/welcome/download/) for Windows x64, Windows ARM64 and Android are the same files as in the original review kit. The [signed download records](../cloudflare/direct/) list the approved sizes and hashes. The private kit, Android test companion, store bundle, server images and source archives remain separate. There is no store listing or personal-server deployment.

| Package                                         | Use                                                        | Evidence and limitations                                                                                                                                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser and PWA                                 | [Install](GUIDE.md#install-and-open-offline)               | Chrome 159 installed the live build, restarted twice offline and verified note and ZIP bytes. Edge 159, Chrome 159 and Chromium 160 passed local installation, offline recovery, update and reconnect checks. |
| `Notive_0.1.0_x64-setup.exe`                    | [Windows](../apps/desktop/README.md)                       | Unsigned NSIS. Windows 11 x64, WebView2, restart, folder and credential checks passed. Default-browser dispatch, real desktop clipboard and physical display changes remain open.                             |
| `Notive_0.1.0_arm64-setup.exe`                  | [Windows on Arm](../apps/desktop/BUILD.md)                 | Unsigned NSIS. Cross-built application and matching WebView loader inspected. Owner deferred execution.                                                                                                       |
| `Notive-0.1.0-review.apk`                       | [Android](MOBILE.md)                                       | Separate review ID and test certificate. Android 16 passed restart, document, backup, handoff and replacement-install checks in software emulation. No Samsung or Pixel hardware run.                         |
| `Notive-0.1.0-unsigned.aab`                     | [Store preparation](../mobile/store/README.md)             | Unsigned release bundle. The review APK is the installable file.                                                                                                                                              |
| `Notive-0.1.0.mjs` and `Notive-0.1.0-local.zip` | [Portable](PORTABLE.md)                                    | Optional Node 26 packages. Both launchers checked over loopback.                                                                                                                                              |
| Private Docker images and source                | [Offline setup](HOSTING.md#start-a-supplied-private-image) | Each Linux architecture has a compressed image, local-only Compose file, ZimaOS template and backup helper. Protect all four volumes.                                                                         |
| Cloud providers                                 | [Public checks](CLOUD.md#public-service-results)           | Google Drive, Dropbox and personal OneDrive passed sign-in, file, conflict, recovery and resume checks on both services. Microsoft required administrator approval before work or school file access.         |
| MCP                                             | [Client setup](MCP.md)                                     | Real Node STDIO and HTTPS with SDK and Codex CLI. Synthetic identity issuer. Other vendor clients need independent evidence.                                                                                  |

Consult [validation](VALIDATION.md) and the [progress log](../PROGRESS.md) for revisions, commands and exceptions. The [review checksum list](review-0.1.0.sha256) applies to these exact nine private packages. Rebuilds can differ, particularly for native installers. From the review folder with the four platform subdirectories, use `sha256sum --check` with a trusted copy of that list. Alternatively compare the SHA-256 of each received file with the private handoff using `Get-FileHash -Algorithm SHA256 <file>` on Windows or `sha256sum <file>` on Linux. A checksum alone does not establish publisher identity.

### Windows and Android only

Extract the private `Notive-0.1.0-Devices.zip` and start with `START-HERE.txt`. It includes both Windows installers, the Android review APK, three signed update records, the Field atlas sample, notices and installation help. Its SHA-256 is `4601c84e5176f6a1608d11c74d3abc05b84219a44842d478a2040d8d07719d56`. Keep the original file names when using [verified updates](UPDATES.md). Build 2 can verify build 3 in the app. Older builds without the update panel require a backup and direct installation.

The private Windows, Android, portable and Docker builds use [b8ef3d5](https://github.com/JNathan34/Notive/commit/b8ef3d547494055744ae026b8ff9de48fe9c5dfa). Both offline images include the password-change fix and passed fresh-engine load, restart, recovery and rollback. The shared site uses [fa2bf74](https://github.com/JNathan34/Notive/commit/fa2bf74a6d76f69f6aebe26a2e5f11d95e10b074). The private review gate uses [8c4ebe8](https://github.com/JNathan34/Notive/commit/8c4ebe82de4a2cfc998ccb5c5f229d74936baac2). Check the accompanying source inventory for the final documentation and packaging revision.

## Offline review folder

Extract the whole private ZIP and open `START-HERE.html` locally. The download page lists the two installers, the Android APK, the portable archive and both Docker images. Open **Check a download with SHA-256** and select one of those six files with its original name. The browser checks the name, length and bytes on the device. It cannot authenticate the copy of the guide. Compare its digest list with the [independent record](review-0.1.0.sha256). If a check fails, stop and obtain a trusted copy. Manual digests remain available without JavaScript. Open **Offline handbook** for installation, recovery, provider configuration and self-hosting. The handbook and the Field atlas sample work without a connection. The companion `START-HERE.md` links to source, hosting and test evidence. Do not publish this folder with the website.

To reproduce the index, build the site from the reviewed source. Prepare a fresh directory containing the exact platform files above and the four guides `Windows/INSTALL.txt`, `Mobile/INSTALL.txt`, `Portable/START-HERE.txt` and `Docker/INSTALL.txt`. Include `START-HERE.md`, `Evidence/RESULTS.txt`, `Evidence/NOTICES.txt` and the sample from `apps/site/dist/media/Field-atlas.zip` as `Evidence/Field-atlas.zip`. Verify all nine digests before packaging. From the repository run the following with a private staging directory outside the source tree.

```sh
node deploy/review-guide.mjs "$REVIEW_DIR/Guide"
node deploy/review-page.mjs "$REVIEW_DIR"
node tests/manual/review.mjs "$REVIEW_DIR"
node tests/manual/guide.mjs "$REVIEW_DIR/Guide"
```

The [handbook](../deploy/review-guide.mjs) converts 15 chapters into self-contained local pages. Its [checks](../tests/manual/guide.mjs) follow local links, compare section anchors, check the page layout at five sizes and test keyboard navigation. The [index generator](../deploy/review-page.mjs) checks all nine package digests against the private record and compares the sample ZIP to the repository copy, verifies local links, embeds the fonts and Windows screenshot and refuses to overwrite an existing index. The [browser check](../tests/manual/review.mjs) uses offline Chromium and WebKit, both themes, keyboard operation, widths from 320 to 1440 pixels and targeted axe checks. It verifies the [file checker](../deploy/review-verify.js) against an intact APK, a single flipped bit, a short file, a wrong name and a simulated read failure. It also exercises a large Linux image in Chromium. The page permits only the bundled script by hash and blocks network connections from that script. A matching checksum is useful only when its source is trusted. Keep the signed distribution decision separate.

## Compatibility and recovery

1. Before changing versions, let active saves finish, pause synchronisation and export each vault to a separate device. Preserve any device with unsent edits. Restore a copy and compare notes, frontmatter, attachments and canvas files.
2. The name changed from Folio to Notive. Browser storage keys, native IDs, PWA ID, project and database identifiers stay stable. The web origin, browser profile and Android review package define separate stores. Use an export to move between stores.
3. Portable format 1 keeps ordinary files. IndexedDB schema 4 accepts earlier Blob records and records new binary data as ArrayBuffers with MIME metadata. Use a separate profile for older versions and restore the pre-upgrade export. Avoid downgrading the only copy of a database.
4. The [private API 1.3.0](API.md) stays under `/api/v1`. Update server and clients together. Older clients may receive HTTP 428 while a binding is missing. Protect queued work, close all app windows after saving and reopen to accept a waiting worker. Review sync activity before resuming.
5. The server uses SQLite schema 6. Keep the previous image and a matching [cold backup of all four volumes](HOSTING.md#backup-and-restore-drill) before the first new start. Roll back into empty volumes with the matching older state. Never lower the version field on real data.
6. Use [Updates](UPDATES.md) with the same Windows architecture or Android review ID and signer. Confirm installation in the operating system. Export before switching from a review to a release build. The operator signs private update records manually. Windows publisher signing and Android store signing remain separate.

## Server drill

On a fresh disposable Linux VM with Docker, Compose, sudo and curl, leave `DOCKER_HOST` unset and use the local default socket. Keep real credentials and existing Docker projects off the test VM. The scripts use dedicated projects, temporary keys and volumes and remove their own fixtures. Ports 4180, 12443 and 12880 must be free on loopback.

```sh
export COMPOSE_DISABLE_ENV_FILE=1
export NOTIVE_DISPOSABLE_DOCKER_TEST=yes
docker compose config --quiet
docker compose -f deploy/casaos.yaml config --quiet
docker build --target runtime --tag folio-vault:local .
bash scripts/verify-container.sh
bash scripts/verify-hosted.sh
```

For a local guest running entirely in CPU emulation, also set `NOTIVE_EMULATED_LINUX=yes` if necessary. This gives the future-schema startup check 120 seconds in place of its normal 25 seconds. It still requires the application's failed startup diagnostic, exit code 1 and an unchanged future schema. The guest must be disposable.

The first drill checks startup, non-root privileges, byte fidelity, restart, cold recovery, a reconstructed v4 database, refusal of an unknown schema and rollback. The second creates a separate local TLS stack, validates the redirect and certificate across recreation, checks the origin policy and confirms a dummy callback value is absent from logs. It uses a local CA without installing trust on the host.

## Prepare private Docker files

Use a clean source archive and build the runtime on each target architecture. Use a new tag and a new output directory. The example below uses a 12-character Git revision and AMD64. Substitute `arm64` on 64-bit Arm. Run the [server drill](#server-drill) in a disposable guest before preparing the handoff. Verify the architecture, image user, saved archive digest and a fresh [local start](HOSTING.md#start-a-supplied-private-image) before sharing.

```sh
rev=$(git rev-parse --short=12 HEAD)
arch=amd64
tag="localhost/notive:0.1.0-$rev-$arch"
docker image tag folio-vault:local "$tag"
node deploy/offline.ts "$arch" "$rev" "$arch"
docker compose -f "$arch/compose.yaml" config --quiet
docker compose -f "$arch/deploy/casaos.yaml" config --quiet
```

Save just that tag using Docker's image save command and gzip in a fresh private directory. Use `Notive-0.1.0-linux-amd64.tar.gz` or `Notive-0.1.0-linux-arm64.tar.gz`. Keep all volumes, test data, secrets and local configuration out of the package. [Template checks](../tests/offline-compose.test.ts) cover both architectures and refusal to overwrite an existing directory.

## Release process

All workflows require a manual dispatch. The owner selected local checks only. Keep the [application and container](../.github/workflows/verify.yml), [Windows](../.github/workflows/desktop.yml) and [Android](../.github/workflows/mobile.yml) workflows idle. Their job definitions build private artifacts and do not publish a release. The latest historical [Verify](https://github.com/JNathan34/Notive/actions/runs/49007780403) and [Android](https://github.com/JNathan34/Notive/actions/runs/49007802946) runs cover `69757d5`. Later checks are recorded separately.

For an approved candidate, update the version in the root, independent package locks, Rust crate and lock, Tauri settings, Android version name and [shared build number](../packages/core/build-number.txt). Follow the [signed update procedure](UPDATES.md) before replacing the public records. Run `npm run check:docs` and the [local checks](../CONTRIBUTING.md#before-review). Use a clean commit, write [release notes](../CHANGELOG.md) and capture the commit, lockfiles, tool versions, target, signatures, tests, known issues and rollback path. Rehearse [Windows signing](../apps/desktop/BUILD.md) and [Android signing](MOBILE.md) in a protected environment. Review dependency notices, archive hashes and metadata after signing. Keep the reviewed source and release checksums separately from signing keys.

The owner approved the three test downloads on the website. A general release still needs decisions on the licence, terms, privacy notice, monitored support channel and production signing identities. Enable only the exact provider and account combinations that pass the [live procedure](CLOUD.md#required-live-checks). Retain the [active broker configuration](CLOUDFLARE.md#what-is-live). Check quotas, restore and access before widening the preview.

## Baseline · 12 December 2026

The clean private main branch and origin both resolved to `33ee829bc224aac9ecf8b25f2df0d06385cd05fe`. Git verified the entire 14-commit history and 241 tracked files. The separate R5 bundle and launcher are historical inputs. Leave them and existing user vaults intact.

[Verify 48992803958](https://github.com/JNathan34/Notive/actions/runs/48992803958) failed Prettier on package.json. The dependency audit passed. The native Linux AMD64 and ARM64 Docker builds reached healthy status then failed the immediate post-restart curl probe. Later app checks were skipped.

The workstation runs Windows 11 Pro x64. Its global Node is 24.16.0. A separate checksum-verified [Node 26.15.0 LTS](https://nodejs.org/en/blog/release/v26.15.0) with npm 11.21.3 matches the workflow. Android Studio, SDK and emulator files are present. No working Docker CLI, WSL distribution, Rust toolchain, macOS or Xcode was found at baseline.

## Implementation and acceptance checklist

Check an item only after recording the environment and observed result. A fixture cannot satisfy an external account, signed binary, device or deployment gate.

- [x] Inspect the checkout, Git history, remote, handover, lockfile, shipping recipes and failed Actions jobs.
- [x] Reproduce a clean install, fix formatting, validate pinned sources, strict types, API contract, tests, advisory checks and production build.
- [x] Review authentication, tenant boundaries, path handling, secret storage, errors, attachment limits, backups and recovery.
- [x] Exercise independent clients and restarts, queue safety, conflict review, byte fidelity, migration and delayed operations.
- [x] Run MCP over real Node STDIO and HTTP with client, permission, approval, audit and undo checks.
- [x] Polish the responsive application and publishable site with actual synthetic-vault screenshots and accessibility checks.
- [x] Verify installed offline launch, editing, reopen, update, reconnect and recovery with the production worker.
- [x] Produce a Windows installer and check installation, local files, offline persistence, restart and recovery.
- [x] Build the Android APK and unsigned bundle. Verify offline restart, documents, install handoff and a replacement installation on the API 36 emulator.
- [x] Verify Windows x64 pairing with a separate browser, OS credentials and approved return. Check the Android handoff intent and Keystore on the emulator.
- [x] Verify restricted-scope cloud adapters and callback handling with local fixtures.
- [ ] Repeat the Android checks on real Galaxy and Pixel hardware and complete provider approval.
- [ ] Verify Windows ARM64 execution on owner hardware when requested. The installer and WebView loader have passed package inspection.
- [x] Run a live Dropbox App Folder test on isolated HTTPS.
- [x] Run a live Google Drive drive.file test on isolated HTTPS.
- [x] Run a live personal OneDrive App Folder test on isolated HTTPS.
- [x] Check the [public sign-in restriction](CLOUD.md#work-or-school-onedrive) with an independent work or school account. Microsoft required administrator approval. Returning without consent kept the app signed out.
- [ ] Complete the OneDrive file tests with an organisation-approved test account and the existing delegated app-folder scope.
- [x] Stage the six production client settings as encrypted bindings while preserving public passkeys. Test a disposable passkey profile.
- [x] Complete the one-time production key entry, verify the protected local copy and activate storage while retaining the same account directory and domain.
- [x] Check the three public callbacks, independent browser sign-ins, real files, external rename, two-client transfers and app relaunch.
- [ ] Test real device pairs, provider revocation, re-linking, renewal after natural expiry and provider recycle-bin restore separately.
- [x] Exercise real Docker setup, restart, upgrade, failed upgrade and independent restore on each architecture.
- [x] Prepare hosted and ZimaOS operator recipes with HTTPS, storage, secret, monitoring, rollback and backup instructions.
- [x] Prepare private review artifacts, checksums, pinned workflows, release notes, contributor guidance and support links.
- [x] Record external blockers, approvals and actual deployment state. Keep public distribution, paid resources and licence decisions with the owner.

See [progress](../PROGRESS.md) and the [failure matrix](VALIDATION.md) for evidence.
