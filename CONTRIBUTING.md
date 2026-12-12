# Contributing

This is a private development project. Wait for owner approval before making it public, accepting public contributions, choosing a licence, creating an externally accessible service or incurring costs. Start with [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), [progress](PROGRESS.md) and [security](SECURITY.md).

## Development

Use Node 26 with npm workspaces and a fresh source directory. From the root install the pinned packages and launch the local web app.

```sh
npm ci --ignore-scripts
npm run dev
```

Use a dedicated test profile. The Vite server is at http://127.0.0.1:5173 and proxies API calls to loopback port 4180. For server setup and callbacks run the complete build and access it through its own configured origin. Never put a user vault, real token or credential into the repository. The fixture modules in `packages/testing` generate synthetic data.

## Before review

```sh
npm run lint
npm run openapi -- --check
npm run typecheck
npm test
npm run build
npx --no-install playwright install chromium webkit
npm run e2e
npm run benchmark
npm audit
```

`npm run lint` checks Prettier formatting. Strict TypeScript includes unused variables, explicit module syntax and erasable types. Use `npm run format` for a formatting pass. Playwright launches a loopback-only preview and temporary test service on ports 4173 and 4185. Install required browser libraries on Linux. Review desktop, WebKit, touch and server results separately. Do not share unredacted browser traces.

Read [the failure matrix](docs/VALIDATION.md) before changing persistence, the editor, authorization or sync. Add a test for the original failure before fixing a regression. Keep cloud emulators deterministic. Live checks need isolated operator-owned test accounts and explicit authorization. Follow the [live test guide](docs/CLOUD.md#required-live-checks). The desktop project has a separate [build checklist](apps/desktop/README.md).

Keep a change focused. Commit independently testable milestones. Document format, schema, permissions or wire changes with recovery behaviour. State what actually ran and what remains unverified. For UI changes, include keyboard, high contrast, mobile portrait and landscape checks and screenshots using synthetic data. Avoid introducing unrelated dependencies. Recheck package source, maintenance, licence and security advisories before changing pins.

When reporting a defect, use the issue forms only with a synthetic reproduction. Security concerns belong in a private channel.
