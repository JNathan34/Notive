# Project status

## 12 December 2026 · private development snapshot

**Folio has not met the full MVP or production acceptance criteria.** The local-first application is functional in Chromium. Provider, Node, native, real-device and deployment verification gates remain open. No paid services, public infrastructure, licence selection, production credentials, package publication or repository publication.

### Implemented in source

| Area      | Current implementation                                                                                                                                                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web       | Responsive React workspace with multiple local vaults, CodeMirror source and live editing, sanitized reading, templates, tabs, split editing, search, a graph, properties, repaired references, calendar, tasks, transactional attachments with local PDF previews and JSON Canvas.                                        |
| Storage   | IndexedDB schema 3, incremental updates, history, trash, device folder handles, import reports and ZIPs with per-entry SHA-256 checks. Markdown stays portable. Browser-managed storage can be lost.                                                                                                                       |
| Sync      | Durable intent and base records, three-way text merging, persisted conflict drafts, binary copies, dry runs, reviewed destructive plans, revision checks, account binding, cancellation and retry, on-demand attachments and copy, verify and activate migration. Large HTTP uploads support encrypted, resumable staging. |
| Providers | Dropbox App Folder, Google `drive.file` and Microsoft Graph AppFolder API adapters. All await live account verification. No cloud connector has been enabled for production.                                                                                                                                               |
| Server    | Fastify, SQLite schema 5, file-operation recovery, local administrator, optional OIDC, provider broker, scoped sessions, backup ZIPs, scheduled retention, opt-in cloud backup copies, recovery into a new vault, health checks, an OpenAPI 3.1.2 reference, container and reverse proxy recipes.                          |
| AI        | Official MCP SDK with explicit local and remote vault scopes, read, search, edit and organization tools, permission-sensitive results, proposals, pause, revoke, audit and revision-guarded undo. No model API is required.                                                                                                |
| Platform  | Browser-first installable application source and an experimental Tauri desktop host sharing the same interface. Includes a checksum-verified single-file preview generator. No tested native binaries.                                                                                                                     |

### Executed checks

- 97 browser-adapted cases passed together in Chromium. The harness used project test functions with Chai assertions, esbuild-wasm, real IndexedDB, Web Crypto, SQLite WASM and official MCP SDK packages. Service worker events used a simulated cache. Provider HTTP, OIDC endpoints, native invocations and disk failure conditions were fixtures. These results are distinct from running Vitest or the Node server.
- Six additional checks passed for same-size external edits, manual verification and a cancelled scan. Eight two-replica checks passed against a shared test folder using separate databases. See the [method and API validation record](docs/VALIDATION.md#additional-integration-evidence).
- 15 additional checks passed against a real, disposable browser-managed folder, including reopening a stored handle, empty folders, verified writes, an external modification, recovery copies and clean detachment.
- Strict type checking succeeded with the TypeScript 6.0.3 browser compiler. The native project pin is 7.0.2. Prettier's standalone formatter was applied in the staging browser. The Compose documents, both CI workflows and both issue forms parsed as YAML.
- In the actual Chromium interface exercised local creation, editor and reader, backlinks, version history, safe link repair after a stale edit, YAML properties and search, graph, canvas, recurring tasks, trash recovery, portrait and landscape layouts and a folder disconnected from network access. A 51-file Obsidian fixture skipped its plugin and independently round-tripped all 50 supported files. The bundled portable UI reopened a three-note test vault with its note text and backlink intact. After deleting only that synthetic IndexedDB database, the missing-vault warning appeared. ZIP recovery restored all three Markdown files byte for byte and rebuilt the backlink.
- Checked attachment cancellation, switching notes during an upload, PDF page navigation, zoom, text extraction and byte-preserving recovery of rejected previews in Chromium. The file and link commit is atomic in IndexedDB. A worker uses incremental tag and link membership, a bounded update journal and cached note summaries. The tests cover changed tasks and tags, skipped revisions and vault boundaries.
- Checked 12 desktop states in light and dark themes with axe-core after fixing text contrast, names, headings and landmarks. Phone navigation, focus return and the keyboard graph list were also exercised. Real-device and screen-reader checks remain open. See [scope](docs/VALIDATION.md#accessibility-checks).
- [Benchmarks](docs/BENCHMARKS.md) record actual browser results for 1,000, 10,000 and 50,000 synthetic notes. Hardware acceleration and physical device memory still need measurement.
- The [failure matrix](docs/VALIDATION.md) distinguishes exercised paths from tests still requiring live systems. The initial source snapshot and subsequent builds are separate private development artifacts.

### Current engineering decisions and limitations

Each vault has one primary location. Server state, credentials and independent backups stay out of Markdown. The hosted broker handles plaintext during sync, including temporary encrypted staging for large files. Recovery snapshots and approval limit damage on providers with preflight-only updates. They cannot eliminate races with independent external editors. ZIP imports are bounded at 512 MiB total and 96 MiB per file. Built-in server snapshot limits and recovery steps are in [hosting](docs/HOSTING.md).

The execution environment prevented all shell startup while mounting the read-only `.git` path. Direct workspace patches also failed. Staging used an isolated browser compiler and private archives. No local repository files or Git commits were created. No existing user vault was used. The package lock was assembled from the registry with integrity metadata and compatible ranges. A clean npm installation and native tool run are still mandatory.

### Required external checks and credentials

1. Run [the host verification sequence](CONTRIBUTING.md), Node-only server and STDIO tests, the Playwright projects, actual installed service worker, dependency advisories and Docker on both target architectures. The browser advisory lookup could not complete. Perform a real backup and disaster recovery rehearsal.
2. Supply operator-owned test registrations and accounts for [Dropbox, Google, Microsoft](docs/CLOUD.md), and an HTTPS test deployment. Prove Dropbox first, then verify each remaining adapter independently. Check restrictive grants, quotas, lost sessions and two-device conflict recovery live.
3. Use a test OIDC provider and a separately configured OAuth issuer with MCP clients. The SDK in-process initialization does not establish product-specific compatibility. No live ChatGPT, Codex or Claude workspace is connected.
4. Build, audit and test [desktop targets](apps/desktop/README.md) independently. Review physical mobile devices, screen readers, actual memory, GPU, storage pressure and OS background lifecycle. A future native mobile wrapper remains optional.

The [roadmap](docs/ROADMAP.md) is the prioritized backlog. The next milestone is host and live storage verification. Nothing has been deployed.
