# Folio

Folio is a local-first Markdown workspace. Write a note, type `[[a related idea]]`, open its backlinks, and follow your connections on a graph. Keep your vault on one device, in a folder you choose, or on a private server. Notes, attachments and canvases can leave the application as ordinary files.

**Private development build · 0.1.0 · R5.** Folio is a working name. The local editor and shared logic have been exercised in Chromium. The cloud adapters still need independent account tests. Native builds, the Node service and Docker have not passed their release checks. Start with a disposable copy. See [progress](PROGRESS.md) before choosing a storage mode.

![The working Folio reader, file tree and note details](docs/screenshots/reading.jpg)

## Try the local build

If you received the one-file evaluation build, save the full code block as `folio.mjs` and run `node folio.mjs` with Node 26. Visit http://127.0.0.1:4173. The embedded ZIP is checked in memory. The local launcher has no cloud credentials, backend, MCP host or installation step. [Portable instructions](docs/PORTABLE.md) cover verification and the alternative ZIP launch.

## Open the source package

The combined R5 evaluation file, `folio.mjs`, can also create the complete repository offline. It requires Node 26. Use a fresh folder. The first command checks the archives in memory. The second writes a new `Folio-R5` folder and refuses to replace an existing one.

```sh
node folio.mjs --verify
node folio.mjs --source
```

Open `Folio-R5/folio-source.zip` with an ordinary ZIP reader. To keep the Git history, use these commands instead.

```sh
git clone --branch main Folio-R5/folio.bundle folio
cd folio
git fsck --full
```

**Use R5 for further testing.** Export a separate backup before switching builds. R4 fixed a sync race between windows. R5 saves selected conflict sections as drafts and adds an owner-only file comparison before applying AI proposals. Update the web interface and server together. The new approval API refuses an older client that sends no review digest. See the [verification notes](docs/VALIDATION.md#r5-review-and-sync-workflows).

## Try the web app

With Node 26 and npm installed, run the following commands from the extracted or cloned repository root.

```sh
npm ci --ignore-scripts
npm run dev
```

Open http://127.0.0.1:5173 and choose **Create a local vault**. Give it a name and keep the starter note if you want a short tour. No account, subscription or model key is needed. Create a note, add a link with double brackets, switch to **Read**, follow the link and open **Graph**. Use **Export vault** to save a verified ZIP before changing browser profiles, clearing site data or moving to another address.

For the installable build, run `npm run build` followed by `npm run preview` and open http://127.0.0.1:4173. The preview launcher serves static files on loopback. Use the browser's install command where available. Allow the first load to finish online before checking offline launch. The development server does not register the production service worker. **The two addresses have separate local storage.** Use ZIP export and import to move between them.

A separately packaged [portable build](docs/PORTABLE.md) can be evaluated with Node without installing dependencies. For the full application and API use [self-hosting](docs/HOSTING.md).

## Choose one primary location

| Mode          | Primary files                                                                          | Offline edits             | Access beyond this device                                                                 |
| ------------- | -------------------------------------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------- |
| Local vault   | IndexedDB in a browser profile. ZIP export contains actual UTF-8 files.                | Yes                       | Export and import a copy.                                                                 |
| Device folder | User-selected directory in supported browsers. Working data also resides in IndexedDB. | Yes                       | Open the ordinary files in another editor with care. Review replacements before applying. |
| Self-hosted   | Ordinary files on the server. SQLite holds operational state.                          | Queued until reconnection | Sign in at a private HTTPS origin. Docker and real server tests pending.                  |
| Cloud         | App-specific provider folder and a device working copy.                                | Queued until reconnection | Requires a configured broker. Dropbox, Drive and OneDrive await live verification.        |

There is no public service to sign up for. The server can process file contents during sync. Plain Markdown and ZIPs are readable by the storage operator. Browser data can be evicted. Keep independent backups. [Security and privacy](SECURITY.md)

## What is in the source

- Source, live editing and reading views, formatting commands, internal links, safe link repair, task checkboxes, frontmatter, outline, related notes and backlinks.
- Tabs, split editing, favourites, virtualised folders, history, trash, attachment import, templates, calendar and daily, weekly and monthly planning.
- Offline search with field filters and saved queries, a zoomable graph and a portable JSON Canvas editor.
- Verified archive import and export, scoped device folders, persistent operations, conflict review, server snapshots, recovery and copy-first migration.
- A local STDIO MCP server and an optional remote resource with per-vault permissions, owner approvals and undo. No hidden model calls.

![First-time setup](docs/screenshots/onboarding.jpg)
![Vault graph with the synthetic field notebook](docs/screenshots/graph.jpg)
![A JSON Canvas opened in the running application](docs/screenshots/canvas.jpg)
<img src="docs/screenshots/mobile.jpg" width="320" alt="Folio at a phone viewport" />

The screenshots use synthetic notes in the actual Chromium UI. They do not depict live provider accounts or installed native apps.

## Platform status

| Target                                                             | Evidence and remaining checks                                                                                                                                           |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chromium web on Linux x64                                          | Application and workers exercised in an isolated browser. Installed service worker, the production Vite bundle and clean-profile memory checks are pending.             |
| Firefox, Safari and Chromebook                                     | Web targets. No verified release on these platforms. Use ZIP import if a folder picker is unavailable.                                                                  |
| Android, iOS and iPadOS                                            | Responsive web UI with phone and tablet layouts. Physical keyboard, touch, storage persistence and PWA lifecycle checks pending. No mobile wrapper distributed.         |
| Windows x64 and ARM64, macOS Intel and Apple Silicon, Linux        | [Tauri source](apps/desktop/README.md) targets local editing with the shared frontend. Build, signing and functional verification pending for each OS and architecture. |
| Linux server AMD64 and ARM64, Windows Docker, NAS and Raspberry Pi | Container recipe and deployment examples provided. Test images, volumes, recovery and resource use on the intended target before use.                                   |

## Documentation

| Purpose                                  | Start here                                                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Write, import, search and recover        | [User guide](docs/GUIDE.md)                                                                                                 |
| Deploy a private server or recover it    | [Hosting and backups](docs/HOSTING.md)                                                                                      |
| Register and verify storage integrations | [Cloud setup](docs/CLOUD.md)                                                                                                |
| Connect a compatible assistant           | [MCP setup and tools](docs/MCP.md)                                                                                          |
| Understand the code                      | [Architecture](docs/ARCHITECTURE.md), [API](docs/API.md), [dependencies](docs/DEPENDENCIES.md)                              |
| Review release readiness                 | [Progress](PROGRESS.md), [failure matrix](docs/VALIDATION.md), [benchmarks](docs/BENCHMARKS.md), [roadmap](docs/ROADMAP.md) |
| Contribute privately                     | [Contribution guide](CONTRIBUTING.md), [engineering rules](AGENTS.md), [change log](CHANGELOG.md)                           |

Source is organized into npm workspaces under `apps` and `packages`. Tests use Vitest and Playwright. See the [verification workflow](.github/workflows/verify.yml) for the intended CI gates. No repository publication or permanent software licence has been approved. See [licence options](docs/LICENSE-OPTIONS.md).
