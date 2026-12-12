# Original implementation sequence

This describes the initial order of work. Use the [release checklist](RELEASE.md) for completion, the [validation record](VALIDATION.md) for environments and the [roadmap](ROADMAP.md) for remaining work.

Work in testable slices. Use PROGRESS.md for current evidence.

| Order | Deliverable                                              | Exit check                                                                                                                                              |
| ----- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Foundation, design tokens, domain and storage            | Two isolated vaults, portable paths, recoverable local edits, strict builds                                                                             |
| 2     | Editing, links, search, graph, ZIP and offline PWA       | Run the full create, close, reopen, edit, export and reimport flow at desktop and phone widths                                                          |
| 3     | Sync planner, queue and conflict UI                      | Two writers, interrupted transfers, empty listings, invalid revision, deletion guard and manual recovery                                                |
| 4     | Scoped Dropbox connector, then Google Drive and OneDrive | Verify independently against test accounts before release. If credentials are unavailable, keep unverified adapters gated and continue independent work |
| 5     | Self-hosted filesystem and account service, Docker       | Restart against real files. Confirm permission isolation, backup restore, HTTPS and architecture-specific images                                        |
| 6     | Local and remote MCP, consent and history                | Exercise an SDK client, denied access and undo. Verify provider clients individually                                                                    |
| 7     | Native packaging                                         | Only advertise platforms with tested builds, disk access, update and lifecycle handling                                                                 |
| 8     | Planning, templates, canvas and optional integrations    | Preserve portability, maintain a usable core when disabled and confirm offline behaviour                                                                |
| 9     | Hardening, benchmarks and release                        | Execute the failure matrix, accessibility checks, dependency review, live provider tests, restore rehearsal and publication review                      |

Priority within every phase is data integrity, access boundaries, everyday usability, then breadth. Keep all incomplete paths visible in the backlog. Never commit secrets, publish packages, deploy public infrastructure, select a final licence or incur charges without approval.
