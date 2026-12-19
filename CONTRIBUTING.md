# Contributing to Notive

Start with [the engineering guide](AGENTS.md), [architecture](docs/ARCHITECTURE.md), [progress](PROGRESS.md) and [security policy](SECURITY.md). Source and review builds are private. Keep the Folio repository, profile names and wire identifiers stable. See the [brand map](docs/BRANDING.md) for artwork and customer-facing text.

## Development

Use a fresh source directory, Node 26.15.0 and npm 11.21.3. The root workspace covers the web app, Node services and shared packages. Independent locks cover Cloudflare, mobile and desktop tooling. Use a dedicated browser profile and the synthetic fixtures in [packages/testing](packages/testing/). Keep personal data, test account credentials, trace archives and real device profiles outside the repository.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run dev
```

Open <http://127.0.0.1:5173>. Development API calls proxy to loopback port 4180. For a service worker, server setup and callbacks, run `npm run build` followed by `npm start` and use the configured server origin. Follow [hosting](docs/HOSTING.md) for server settings. Use a fresh data directory for tests.

## Before review

Use local checks. Hosted workflows require manual dispatch and consume the owner's runner allowance. Keep them idle. The following commands run from the repository root. Install OpenSSL and the browser dependencies for your OS. Give the browser tests exclusive use of loopback ports 4173 and 4185.

```sh
npm run lint
npm run check:docs
npm run typecheck
npm run openapi -- --check
npm test
npm run build
npx --no-install playwright install chromium webkit
npm run e2e
npm run check:pairing
npm run check:review
node scripts/check-replicas.mjs
npm run check:pwa
npm run check:updates
npm run pack:local
npm run check:portable
```

- Lint uses Prettier. Format only the files you changed. The docs check validates local links including exact case, package versions, branding and the API operation count. For a contract change run `npm run openapi`, check the diff and update the [API guide](docs/API.md).
- TypeScript enforces unused symbols, explicit module syntax and erasable types. Report the actual platform and Playwright projects. `node scripts/check-pwa.mjs chrome` tests an installed Chrome in its own temporary profile. On a Windows desktop, `node scripts/check-pwa.mjs msedge` runs installed Edge with a separate profile and minimised windows. Its standalone launch requires desktop mode on the tested version. Use `npm run benchmark` to compare the same synthetic fixtures.
- The [two-browser exercise](scripts/check-replicas.mjs) also runs [vault migration](docs/VALIDATION.md#migration-interruption-and-independent-backup). It creates its own loopback server, cuts off a transfer after the first confirmed write, restarts the service and checks the recovered exports in both profiles. No account, real directory or network provider is needed.
- Run [the MCP client exercise](docs/MCP.md) with an available Codex executable. The owner review exercise listed above runs an independent SDK client, HTTPS server and owner browser. No model call is needed.
- For [Cloudflare](docs/CLOUDFLARE.md#build-and-test-without-deploying), run `npm ci --prefix cloudflare --ignore-scripts --no-audit --no-fund` and `npm run check:workers` after building. Use local dry runs and synthetic accounts. Keep deployment credentials out of the test environment.
- Follow the separate [Android](docs/MOBILE.md#rebuild-and-test) and [Windows](apps/desktop/BUILD.md) procedures. Include the package architecture, signature status, device or emulator details and checksum. Use the [container checks](docs/RELEASE.md#server-drill) on a disposable host.
- Review dependency sources, lockfile integrity, platform support, bundled notices and [advisories](docs/DEPENDENCIES.md) whenever a pin changes. Keep release credentials outside CI and developer builds.

## Changes and evidence

Use a synthetic reproduction in an issue or test. If files went missing, pause sync and preserve separate copies before investigating. Report security concerns privately. See [the failure matrix](docs/VALIDATION.md) before changing persistence, authorisation or sync.

Include the regression test, recovery behaviour and evidence for the checks you ran. Document changes to formats, schemas, grants or API compatibility. For UI changes show actual synthetic data at desktop and phone widths, keyboard navigation, light and dark themes, focus and recovery states. Never attach raw traces from a real profile.

Use separate commits for independently reviewable changes. Keep the [checklist](docs/RELEASE.md) and [changelog](CHANGELOG.md) current. Live checks require a separate test service, controlled test accounts and authorisation. Follow the [account procedure](docs/CLOUD.md#required-live-checks) when those are available. Publishing, changing licence terms or provisioning paid services requires a separate owner decision.
