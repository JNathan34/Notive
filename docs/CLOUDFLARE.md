# Notive on Cloudflare

[Website](https://notive.plexpoint.uk/) · [Open the app](https://notive.plexpoint.uk/app/) · [Storage status](https://notive.plexpoint.uk/availability.json) · [Register providers](SETUP.md) · [Private Docker edition](HOSTING.md)

## What is live

The shared site uses static assets on the existing `plexpoint.uk` zone. On 12 December 2026 Cloudflare confirmed version `a5be7659-0258-4eed-9b9f-cf73917944e6` from [1a3237c](https://github.com/JNathan34/folio/commit/1a3237c4c86870f8ffe6c9e22da4eb525c03c7b0). The editor keeps **Done** within reach on short screens. If the device runs out of storage, each unsaved note can be copied separately. Cloudflare uploaded 16 files and reused 50. The [upgrade and rollback tests](#site-updates) passed locally using the previous and current exports. All checks after the initial deployment ran locally.

The private `Hosting` folder contains `Notive-0.1.0-static.zip` (SHA-256 `b0a14b6edc99c77532206c7b6c501d360beec10439b5cb5e46091e5880f303e8`) and `Notive-09169b9-previous-static.zip` (SHA-256 `0243cd6437b1deaf7788beae9eab99dddc29272daa50f8871faaba9a47b99c39`). Keep both archives private. The rollback target is deployment `cf6a2bb5-a634-4d16-aa46-e3d249c63d94`, version `7adaa563-25bf-4b2d-87a5-49b9d2c7f6a9` from [09169b9](https://github.com/JNathan34/folio/commit/09169b9622c5989645aa029520ed068d40c558ac). That build improved ZIP imports, exports and cancellation.

The previous graphics update `d97aaa75-f3e2-4b17-ac0e-c4060b3e2041` from [52d10da](https://github.com/JNathan34/folio/commit/52d10da9ac5a6adaf30bd468febfc69df305004e) reduced the size of two illustrations.

The earlier version `2546430b-c76a-4b3e-8380-9241b33a3ebe` from [82f57ec](https://github.com/JNathan34/folio/commit/82f57ecd4e1b7ce534abfe7b18b84546dbc30c52) fixed search results when Enter is pressed before indexing finishes. Cloudflare uploaded 15 changed files and reused 51. Chrome 159 and Chromium 160 passed the [two-build upgrade check](#site-updates) on loopback.

Earlier that day, Cloudflare version `3c82a5b6-0c30-44b5-9dd5-e80c38a25e5a` published the site and app from [b14c98e](https://github.com/JNathan34/folio/commit/b14c98e03d03cc3f3064c7838efb6da118380857). All 66 asset responses matched the build. Installed Chrome 159 reopened twice offline, saved a Unicode note and recovered its bytes from the exported ZIP.

**Vaults stay local.** Opening the site involves normal web requests to Cloudflare. Writing a local note does not send that note to the host. The site has no server script, provider credentials, device approval service, hosted sync or MCP. Its availability file reports `{"storage":"local"}`. The Git repository, installers and private Docker service remain separate. The public pages request no indexing. Anyone with the address can open them.

### Cost boundary

The zone and Workers dashboard showed the free plans at deployment. The live site uses [free static requests](https://developers.cloudflare.com/workers/platform/pricing/) on the existing domain. No additional domain, storage subscription, tunnel to a personal server or paid service was ordered. Keep the free plans. Recheck account-wide usage and add-ons before enabling dynamic traffic.

Each future broker call could involve multiple database calls and provider subrequests. Review [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/) and [free quotas](https://developers.cloudflare.com/durable-objects/platform/pricing/). Quota exhaustion can interrupt requests or delay cleanup. Pause new traffic and protect pending local edits if a limit is reached. Local runtime tests do not establish hosted capacity. Do not upgrade to bypass a quota.

## Build and test without deploying

Use Node 26.15.0, npm 11, OpenSSL and a fresh private checkout. The build environment needs no real credentials. Set `CI=true`, `WRANGLER_SEND_METRICS=false` and `WRANGLER_SKIP_UPDATE_CHECK=true` for noninteractive work.

```sh
npm ci --ignore-scripts --no-fund --no-audit
npm ci --prefix cloudflare --ignore-scripts --no-fund --no-audit
npx --no-install playwright install chromium
npm run build
npm run check:workers
```

[Staging](../cloudflare/stage.mjs) recreates generated assets inside `cloudflare/.wrangler`. [Compilation](../cloudflare/compile.mjs) checks types and runs local Wrangler dry runs. The tests use workerd, local SQLite, synthetic provider HTTP and a loopback HTTPS origin with Chromium. They never publish a version or complete live consent.

| Configuration in `cloudflare/` | Destination                         | Scope                                                                                                                                  |
| ------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `.wrangler/site-only.json`     | Static preview                      | Historical static service. Unsuitable for a route with active storage classes.                                                         |
| `.wrangler/accounts.json`      | `notive.plexpoint.uk`               | Optional passkey signup and device approval. Vaults remain local. No secret bindings.                                                  |
| `.wrangler/paused.json`        | Same site                           | Emergency account pause. Preserve the directory and keep local use available.                                                          |
| `.wrangler/isolated.json`      | Proposed `notive-test.plexpoint.uk` | Separate `notive-test` Worker, private access gate, test-only registrations and separate database. No hostname provisioned by a build. |
| `.wrangler/notive.json`        | `notive.plexpoint.uk`               | Future public broker. Storage requires registration, independent testing and secure provisioning. Hold for approval.                   |
| `wrangler.jsonc`               | None                                | Local template for binding types and review tests. No route or preview address.                                                        |

The shared site serves the website at `/`, the app at `/app/` and help at `/welcome/help/`. Only hashed bundles get immutable caching. The offline shell excludes the public homepage, API, OAuth, availability and pairing responses. [Headers](../cloudflare/_headers) apply to assets. The broker sets separate restrictions on dynamic responses.

### Passkey accounts

[Account instructions](GUIDE.md#your-notive-account) cover signup, Windows and Android approval, recovery and deletion. On the shared origin, the account build publishes `{"storage":"local","accounts":"passkey"}`. People can sign in from the homepage, the welcome screen or Settings. There is no public directory. Names can repeat. A browser uses its own passkey manager and needs user verification. No email address, password reset service or storage provider is required.

The [account service](../cloudflare/src/passkeys.ts) stores a random account identifier, display name, passkey public material and use counters, the digest of any active recovery code, session digests and temporary challenges in the per-origin **Authority** SQLite object. A challenge is valid for five minutes and can finish once from its originating browser. Security changes require recent authentication. Recovery cancels old passkeys, sessions and pending authorisations. Account deletion removes active records. Cloudflare recovery history can outlast those records. Clearing the app's local storage or closing a session does not delete the hosted profile.

The accounts configuration uses **no provider credentials or token encryption key**. It refuses to initialise against a provisioned broker. The optional Workspace class is reserved for a later storage service. Signing in cannot create a provider link or send a local vault to it. An explicitly configured and approved broker can keep the same origin and Authority when storage is added. The [local migration test](../cloudflare/check-accounts.mjs) verifies the profile and passkey still work, storage consent remains separate and unsafe downgrades fail closed.

### Pausing accounts safely

If signup fails or an incident requires pausing, preserve both Durable Object bindings, the address, the current account code and version ID. With authority for the deployment, use the matching `.wrangler/paused.json` build for maintenance. The local app and website continue to load. The availability file stops offering new accounts. Requests to the API and readiness endpoint receive HTTP 503. Already saved local notes remain accessible. No namespace is removed. This is an operational pause, never a substitute for investigating a data or security incident.

To restore a paused account-only service, first reproduce the issue with an isolated database and check the account build locally. Restore the last compatible `.wrangler/accounts.json` version with the same classes and origin. Verify the original test profile, sign-in, recovery, session revocation and an offline export. Pause and resume have been rehearsed in local workerd. **Never roll back to a static-only deployment after introducing persistent classes.** If a provider broker has been provisioned, use a compatible broker release with its original key and bindings.

### Site updates

Before updating, unpack a trusted copy of the previous static archive outside the project. Run the [local upgrade exercise](../cloudflare/check-upgrade.mjs) from the repository root with two different builds.

```sh
node cloudflare/check-upgrade.mjs ../previous/site-only cloudflare/.wrangler/accounts
node cloudflare/check-upgrade.mjs ../previous/site-only cloudflare/.wrangler/accounts chrome
```

The second command needs a local Chrome installation. Both use a disposable profile and a loopback server. Two windows load the previous version, the server switches to the new files, and the old window opens the graph while the new worker waits. With the server stopped, the test reopens the new app offline, searches for the saved note and compares its exported UTF-8 text. For the rollback drill, reverse the two directories in both commands. Keep the old archive until recovery checks pass. Both directions passed with the `09169b9` and `1a3237c` archives in Chrome 159 and Chromium 160. These local tests never move the live route.

Confirm the account, existing version, free plans, route, Worker name and bindings in **Cloudflare → Workers & Pages → notive**. Stop on any unexpected existing service or changed resource. Use the specific configuration for the target.

```sh
cd cloudflare
node node_modules/wrangler/bin/wrangler.js deploy --dry-run --config .wrangler/accounts.json
```

Only deploy the reviewed account build to the intended site with explicit authority. Preserve its route, Durable Object bindings and migration tag. Save the previous deployment ID, source revision and trusted package. Never use a static configuration to retire an active account service or broker. The optional `node cloudflare/verify-site.mjs chrome --all-assets` from the repository root reads the live site and installs into a disposable profile. Omit it for local-only verification.

## Isolated sign-in review

Use [the owner registration guide](SETUP.md) to start with one provider and an empty test account. Ordinary users will only need the provider's official consent screen and the vault chooser. No ordinary user supplies developer credentials.

1. Confirm that the proposed review hostname and Worker are unused in **DNS → Records**, **Workers & Pages** and Worker routes. A [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) can create DNS records and a certificate. Do not replace an existing route. Keep the personal server separate.
2. Follow the exact fields for [Dropbox](CLOUD.md#dropbox), [Google Drive](CLOUD.md#google-drive) or [OneDrive](CLOUD.md#microsoft-onedrive). Use a separate confidential web registration for each environment. Enter the test redirect verbatim. No native client secret or app redirect is required.
3. Configure the isolated Worker through [Cloudflare's secret bindings](https://developers.cloudflare.com/workers/configuration/secrets/). The dashboard location is **Workers & Pages → notive-test → Settings → Variables and Secrets → Add → Secret** once that service exists. For first provisioning use an approved private secret store with the [Wrangler deployment interface](https://developers.cloudflare.com/workers/wrangler/commands/workers/). Only the owner should enter values. Never put them in a chat, issue, screenshot, command history, plaintext variable, `VITE_` value, browser bundle, device, vault or repository.
4. The isolated config needs `TOKEN_KEY`, a standard Base64 encoding of 32 random bytes, and an independent high-entropy `REVIEW_KEY` of 32–128 characters. Store encrypted recovery copies separately from the database. Each selected client ID and secret must be a complete pair. Omit unconfigured pairs. Existing bindings persist across updates. Remove retired credentials explicitly. Never substitute a guessed key for an existing one.
5. Keep **ACCESS_MODE** at **review** for the isolated service. In a fresh browser, verify the passphrase prompt at `/app/` and denial of unauthorised API access. After entry check `/readyz` and select the enabled provider. A review cookie lasts 12 hours. On Windows or Android use **Use my own server**, enter the isolated origin and approve the device code in the system browser. A gate cannot erase a copy already saved by a tester.
6. With approval for external testing, use the [interactive checks](CLOUD.md#required-live-checks) and sign in personally. Check the scope before confirming synthetic vault creation. Repeat for each provider, including two separate Microsoft account types. No live account pass has been recorded.

| Console                                                                                           | Exact test callback                                               | Binding names                                     |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| [Dropbox](https://www.dropbox.com/developers/apps/create)                                         | `https://notive-test.plexpoint.uk/api/v1/cloud/dropbox/callback`  | `DROPBOX_CLIENT_ID` and `DROPBOX_CLIENT_SECRET`   |
| [Google](https://console.cloud.google.com/auth/clients)                                           | `https://notive-test.plexpoint.uk/api/v1/cloud/google/callback`   | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`     |
| [Microsoft](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) | `https://notive-test.plexpoint.uk/api/v1/cloud/onedrive/callback` | `ONEDRIVE_CLIENT_ID` and `ONEDRIVE_CLIENT_SECRET` |

The following future production redirects are **inactive** on the shared service.

- `https://notive.plexpoint.uk/api/v1/cloud/dropbox/callback`
- `https://notive.plexpoint.uk/api/v1/cloud/google/callback`
- `https://notive.plexpoint.uk/api/v1/cloud/onedrive/callback`

Check either list offline with `npm run check:cloud -- --origin https://notive-test.plexpoint.uk --show-redirects` or substitute the shared origin. Do not promote a test database, credential or passphrase. A public broker requires its own registrations, cost check, incident contact, privacy and terms review, live provider acceptance, recovery drill and release decision.

## Data and operations

[The Worker](../cloudflare/src/index.ts) checks the HTTPS host, allowed browser/native origins, session and account binding. Browser cookies are HTTP-only and Secure. Native tokens are bound to a native origin. Both session types last 12 hours.

- **Authority** is an SQLite Durable Object per origin. It holds account links, encrypted provider tokens, short-lived PKCE data, pending pairings, session digests and disconnect cleanup. **Workspace** is a separate object per linked account. It verifies grants with the authority. Disconnect retires the random channel before deleting staging data. Reconnection gets a different channel.
- The provider holds the primary files. The broker reads bytes during transfer. Tokens and temporary parts use AES-GCM with contextual authentication. There is **no end-to-end encryption**. The Worker limits files to 16 MiB. Uploads from 4 MiB use 2 MiB parts and a one-hour staging deadline. Alarms clean expired records. The private Docker server has a 96 MiB limit. The Workers edition lacks password-based server vaults, OIDC, scheduled server snapshots and remote MCP.
- For the website monitor the homepage, `/app/`, `/sw.js` and `/availability.json`. The account service adds `GET /livez` and `GET /readyz`. Review readiness requires an authorised browser. Readiness checks the authority database and configuration. The broker also verifies its key. External provider health is separate. Check **Workers & Pages → service → Metrics** for unexpected 401, 403, 429, 5xx, rising duration or storage. Invocation logs and traces are disabled on the dynamic templates. Avoid collecting queries, headers, tokens, signed links and files in incident reports.
- Sensitive POST groups allow 12 requests per minute per IP and group. Other limited requests allow 600 per minute per IP. These [local rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) cannot cap global spend. Pause enrolment if needed and respect retry delays.

### Recovery and upgrades

Keep independent dated exports and practise importing on another device. Sync propagates deletions. Protect operator keys, client registrations, release archives and version IDs separately. SQL objects offer [point-in-time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) for the preceding 30 days. The app exposes no public restore endpoint. A live object restore is outstanding.

Before relying on provider accounts for data recovery, rehearse private recovery in an isolated namespace using Cloudflare's bookmark API. A local database restart is insufficient evidence of point-in-time recovery. Stop writes, take a pre-restore bookmark and verify the intended timestamp and key. After restoring, invalidate sessions and pending approvals, reconcile subsequent revocations, discard stale transfers and require fresh consent where appropriate. Never reinstate deleted consent blindly. Recover missing files from the provider's history or an independent export.

For updates, compare generated routes, assets, migration tags and bindings. Keep the prior release and client assets. Finish saving before closing old clients for service worker activation. [Worker rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) can restore compatible code and assets. It cannot rewind keys, SQL or external files. Avoid namespace removal. If schema or bindings have changed, pause writes and deploy a compatible fix. Test recovery with synthetic files before resuming traffic.
