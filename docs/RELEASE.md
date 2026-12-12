# Release readiness

## Baseline · 12 December 2026

The clean private main branch and origin both resolved to `33ee829bc224aac9ecf8b25f2df0d06385cd05fe`. Git verified the entire 14-commit history and 241 tracked files. The separate R5 bundle and launcher are historical inputs. Leave them and existing user vaults intact.

[Verify 48992803958](https://github.com/JNathan34/folio/actions/runs/48992803958) failed Prettier on package.json. The dependency audit passed. The native Linux AMD64 and ARM64 Docker builds reached healthy status then failed the immediate post-restart curl probe. Later app checks were skipped.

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
- [x] Build the Android APK and unsigned bundle. Verify install and offline restart on an emulator.
- [x] Check the Windows x64 system browser, OS credentials and approved return. Check Android handoff and Keystore on the emulator.
- [x] Review and verify restricted-scope cloud adapters and callback handling.
- [ ] Repeat the new Android document and system bar tests on a device. Validate with an actual Samsung or Google phone and live provider approval.
- [ ] Verify Windows ARM64 execution on owner hardware when requested. The installer and WebView loader have passed package inspection.
- [ ] Run a live Dropbox App Folder test on isolated HTTPS.
- [ ] Run a live Google Drive drive.file test on isolated HTTPS.
- [ ] Run live OneDrive personal and managed account tests independently.
- [x] Exercise real Docker setup, restart, upgrade, failed upgrade and independent restore on each architecture.
- [x] Prepare hosted and ZimaOS operator recipes with HTTPS, storage, secret, monitoring, rollback and backup instructions.
- [ ] Verify private review artifacts, checksums, upstream pins, CI, release notes, contributor guidance and support links.
- [ ] Record external blockers, approvals and actual deployment state. Keep public distribution, paid resources and licence decisions with the owner.

See [progress](../PROGRESS.md) and the [failure matrix](VALIDATION.md) for evidence.
