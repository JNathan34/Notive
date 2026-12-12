# Change log

## Unreleased · 0.1.0 development snapshot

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
