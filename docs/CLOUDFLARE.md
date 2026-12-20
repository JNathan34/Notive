# Notive on Cloudflare

[Website](https://notive.plexpoint.uk/) · [Open the app](https://notive.plexpoint.uk/app/) · [Storage status](https://notive.plexpoint.uk/availability.json) · [Register providers](SETUP.md) · [Private Docker edition](HOSTING.md)

## What is live

On 20 December 2026, Worker version `c53695ce-f518-432f-9e0d-f3f6f5408182` from [1dafc64](https://github.com/JNathan34/Notive/commit/1dafc64743d8d55fe74eb76dd4998765cf08b589) served the shared site, including the [account screen](https://notive.plexpoint.uk/app/#account) and [public test builds](https://notive.plexpoint.uk/welcome/download/). Passkeys and all three hosted provider connections are active. The Windows x64, Windows ARM64 and Android downloads, checksums and update records use static assets. All 75 HTTPS routes matched the staged files. Chrome downloaded each package, installed the PWA and checked provider entry, two offline restarts and ZIP bytes. Follow [Site updates](#site-updates) to retain downloads on subsequent deployments.

**Keep the production configuration.** The manifest reports `{"storage":"broker","accounts":"passkey"}`. Use `.wrangler/notive.json` and preserve the production key, six provider settings, Authority and Workspace databases, limits, migration tag and custom domain. The owner completed the first-key procedure. The protected Windows copy passed a local recovery check. The live value cannot be read back. Do not rotate the key, repeat initial setup or deploy a passkey-only or preparation build here. Retain a protected independent recovery copy before replacing this PC.

The earlier private build 3 Hosting archives contain snapshots of the account-only website. Those archives predate the light graph and the working integrations. They contain no live database, Worker or credentials and are unsuitable for restoring the active broker. The preceding compatible release was `14d932df-55a6-4ff8-a259-57a7b466ad3b` from [4fd51a4](https://github.com/JNathan34/Notive/commit/4fd51a48c208dc25658d3e3f4c7e91da03671105). See [recovery and upgrades](#recovery-and-upgrades).

[Three public sign-in and file trials](CLOUD.md#public-service-results) used personal accounts. A [work or school attempt](CLOUD.md#work-or-school-onedrive) stopped at Microsoft’s administrator approval screen. No work files were accessed. Opening an account leaves local vaults on the device until you choose storage. The [private test deployment](#isolated-sign-in-review) has independent credentials, databases and [file tests](CLOUD.md#isolated-service-results). Remote MCP is unavailable on the shared service.

### Cost boundary

The existing zone and Workers service were on free plans at deployment. Static assets, dynamic requests and storage have [different limits](https://developers.cloudflare.com/workers/platform/pricing/). No plan upgrade, paid domain, personal-server tunnel or paid add-on was ordered. Keep the free plans and confirm account-wide usage before adding traffic.

Each broker call can involve multiple database calls and provider subrequests. Review [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/) and [free quotas](https://developers.cloudflare.com/durable-objects/platform/pricing/). Quota exhaustion can interrupt requests or delay cleanup. Pause new traffic and protect pending local edits if a limit is reached. Local runtime tests do not establish hosted capacity. Do not upgrade to bypass a quota.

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

| Configuration in `cloudflare/`       | Destination                | Scope                                                                                                                                 |
| ------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `.wrangler/site-only.json`           | Static preview             | Historical static service. Unsuitable for a route with active storage classes.                                                        |
| `.wrangler/accounts.json`            | Initial accounts only      | Historical passkey deployment with no storage links. Incompatible with the current database.                                          |
| `.wrangler/prepare-connections.json` | Initial provisioning only  | Historical staging mode for an unkeyed database. Incompatible with the active service.                                                |
| `.wrangler/paused.json`              | Same site                  | Emergency account pause. Preserve the directory and keep local use available.                                                         |
| `.wrangler/isolated.json`            | `notive-test.plexpoint.uk` | Separate live Worker with private access, test-only registrations and an independent database. Building locally makes no DNS changes. |
| `.wrangler/notive.json`              | `notive.plexpoint.uk`      | Active public service with passkeys, Google Drive, OneDrive and Dropbox. Keep all seven encrypted settings.                           |
| `wrangler.jsonc`                     | None                       | Local template for binding types and review tests. No route or preview address.                                                       |

The shared site serves the website at `/`, the app at `/app/` and help at `/welcome/help/`. Only hashed bundles get immutable caching. The offline shell excludes the public homepage, API, OAuth, availability and pairing responses. [Headers](../cloudflare/_headers) apply to assets. The broker sets separate restrictions on dynamic responses.

### Passkey accounts

[Account instructions](GUIDE.md#your-notive-account) cover signup, Windows and Android approval, recovery and deletion. On the shared origin, the active build publishes `{"storage":"broker","accounts":"passkey"}`. People can sign in from the homepage, the welcome screen or Settings. There is no public directory. Names can repeat. A browser uses its own passkey manager and needs user verification. Passkey signup works without an email address or a storage connection.

The [account service](../cloudflare/src/passkeys.ts) stores a random account identifier, display name, passkey public material and use counters, the digest of any active recovery code, session digests and temporary challenges in the per-origin **Authority** SQLite object. A challenge is valid for five minutes and can finish once from its originating browser. Security changes require recent authentication. Recovery cancels old passkeys, sessions and pending authorisations. Account deletion removes active records. Cloudflare recovery history can outlast those records. Clearing the app's local storage or closing a session does not delete the hosted profile.

A passkey sign-in on its own does not link storage. In Account, someone who is signed in can add a provider as another sign-in method. Signing in with an unlinked provider while signed out creates a separate profile. The [local migration test](../cloudflare/check-accounts.mjs) verifies profile and passkey continuity, permission screens and rejection of unsafe downgrades.

### Preparing the first storage key

**Completed for the shared site. Skip to [Site updates](#site-updates) for normal releases.** Only use this sequence on an existing public **passkey-only** deployment with no previous storage links or broker key. Confirm the current version, accounts, custom domain, bindings, backup and free tier first. A [dashboard secret change](https://developers.cloudflare.com/workers/configuration/secrets/) publishes immediately.

1. Test the upgrade locally. Use the staged `.wrangler/prepare-key.json` config on the same Worker and origin. It uses the accounts assets and the original databases. Verify the passkey screen and that all storage choices are off.
2. In the Worker’s production settings add **TOKEN_KEY** as a **Secret** for production only. Use a separate, backed-up, random 32-byte key encoded as Base64. Keep it out of logs, files in the repository, chat, screenshots and previews. Verify the encrypted binding, sign-in screen and service readiness after the change. The preparation mode ignores this value and refuses provider credentials.
3. After checking the backup, move to `.wrangler/notive.json` while retaining the encrypted key. Check readiness, the existing accounts and the empty provider list before adding any client credentials. Add both encrypted settings for each tested provider together. Use the [public-site check](../cloudflare/verify-site.mjs) with the exact enabled list, for example `node cloudflare/verify-site.mjs chrome --broker --providers=google,dropbox --all-assets`.
4. Once the broker first uses its key, preserve that key and use a compatible broker build for upgrades or rollback. The account-only and preparation modes reject a provisioned database. Never replace the key to resolve a failed status check.

#### Preparing registrations before the first key

**For a new service only.** When the owner will enter the key separately, use the tested `.wrangler/prepare-connections.json` deployment instead of the key-only preparation in step 1. This explicit staging mode **does not open a broker**. It ignores provider registrations and the key, including partially edited entries. It serves the same account-only assets, retains passkey sign-in and exposes no authorisation routes. Like key-only preparation, it refuses any previously keyed or linked database.

1. Confirm the correct public Worker, a passkey-only database, production origin and the account-only responses. Add only the encrypted client pairs for tested registrations. Never use review credentials, preview environments or plain-text bindings. Confirm the exact secret names and types after each dashboard deployment. Check `/readyz` and an empty provider list after every change.
2. The owner enters the separate production key as described in step 2 above. **Entering it does not activate any provider.** Keep a protected recovery copy. Confirm the three preconditions before changing modes. The key is backed up, each intended client pair is complete, and all other provider bindings are absent.
3. To activate, deploy the reviewed `.wrangler/notive.json` broker with the existing production secrets preserved. Verify availability against the exact intended list, repeat consent and use new disposable vaults. The old preparation deployment is unsafe for rollback once the broker has run. For an incident, pause while retaining the bindings and namespaces, then recover with the original key and a compatible broker.

The [staging check](../cloudflare/verify-staging.mjs) runs on your PC with the local Cloudflare build and an existing Wrangler sign-in. In the repository root run `node cloudflare/verify-staging.mjs --live` to verify the active version, exact production settings, secret binding types, passkey status and empty storage list. After the owner enters the key, use `node cloudflare/verify-staging.mjs --require-key`. Exit 2 means the key is missing. Exit 1 means the setup could not be verified. Neither command can read the stored values, prove the key matches the backup, change bindings or activate storage. Stop before activation on either error.

### Pausing accounts safely

If signup fails or an incident requires pausing, preserve both Durable Object bindings, the address, the current account code and version ID. With authority for the deployment, use the matching `.wrangler/paused.json` build for maintenance. The local app and website continue to load. The availability file stops offering new accounts. Requests to the API and readiness endpoint receive HTTP 503. Already saved local notes remain accessible. No namespace is removed. This is an operational pause, never a substitute for investigating a data or security incident.

To restore a paused account-only service, first reproduce the issue with an isolated database and check the account build locally. Restore the last compatible `.wrangler/accounts.json` version with the same classes and origin. Verify the original test profile, sign-in, recovery, session revocation and an offline export. Pause and resume have been rehearsed in local workerd. **Never roll back to a static-only deployment after introducing persistent classes.** If a provider broker has been provisioned, use a compatible broker release with its original key and bindings.

### Site updates

**Keep the approved test downloads in the production release.** Ordinary builds and `npm run check:workers` deliberately stage a site without native packages. Run the following from the repository root **after** those checks and before every production dry run. The directory on the release PC contains only `3/` and the three owner-approved files listed by the [signed records](../cloudflare/direct/). Each file must match the signed size, name and SHA-256 value. Never point this at the private handoff or add binaries to Git.

```powershell
$installers = Join-Path $env:LOCALAPPDATA 'Notive-Operator/Installers'
node cloudflare/stage.mjs --public-installers $installers
if ($LASTEXITCODE) { throw 'Check the signed package set' }
node cloudflare/compile.mjs
if ($LASTEXITCODE) { throw 'Check the local dry runs' }
npm --prefix cloudflare test
if ($LASTEXITCODE) { throw 'Check the public download buttons and isolation tests' }
```

The browser check saves all three downloads and their checksum list, compares the received bytes and discards the temporary copies. The APK appears first on Android. Downloading requires no account. The browser’s offline cache excludes these files. Only `.wrangler/release` carries the native packages. If staging runs again, repeat this step. Never deploy an ordinary local build over the public downloads.

Before updating, preserve a trusted copy of the active release’s static directory outside the project. Use the same storage mode for both versions. Run the [local upgrade exercise](../cloudflare/check-upgrade.mjs) from the repository root with two distinct web builds.

```sh
node cloudflare/check-upgrade.mjs ../previous/release cloudflare/.wrangler/release
node cloudflare/check-upgrade.mjs ../previous/release cloudflare/.wrangler/release chrome
```

The second command needs a local Chrome installation. Both use disposable profiles on loopback. Two windows load the previous version and a lazy view while the next worker waits. After closing both, the test searches offline and compares the exported note with its original UTF-8 bytes. Reverse the asset directories for a local rollback rehearsal. Chrome 159 and Chromium 160 passed in both directions between the broker builds from `4347f35` and `71b3447`. The account chooser change in `4fd51a4` retained those 72 static files. Both browsers then passed the same two-way checks between `4fd51a4` and `fa2bf74`. These exercises leave the live route and account database untouched.

Confirm the account, existing version, free plans, route, Worker name and bindings in **Cloudflare → Workers & Pages → notive**. Stop on any unexpected existing service or changed resource. Use the specific configuration for the target.

```sh
cd cloudflare
node node_modules/wrangler/bin/wrangler.js deploy --dry-run --config .wrangler/notive.json --keep-vars
```

With authorisation, deploy the reviewed broker using the command above without `--dry-run`. Keep the configuration, the existing secrets and `--keep-vars`. Check that all traffic uses the intended version. Run `node cloudflare/verify-site.mjs chrome --broker --providers=google,onedrive,dropbox --all-assets --downloads` from the repository root for the current shared deployment. This verifies static files, anonymous configuration, sign-in entry and an offline export. Test actual provider consent and file access separately. Use only local checks when the target is a local build.

## Isolated sign-in review

The [private site](https://notive-test.plexpoint.uk/app/) has eight encrypted settings. Keep the review and token keys and all three provider client pairs across deployments. Sign in with the private review passphrase. The login form uses same-origin referrers to retain the POST origin. The rest of the private service sends no referrer. The [operator instructions](SETUP.md) cover registration and the Microsoft expiry date. The public and private services require separate registrations.

For a new independent test installation, follow the sequence below. For this site, preserve the existing worker, host, classes, secret bindings and application identity.

1. Confirm that the proposed review hostname and Worker are unused in **DNS → Records**, **Workers & Pages** and Worker routes. A [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) can create DNS records and a certificate. Do not replace an existing route. Keep the personal server separate.
2. Follow the exact fields for [Dropbox](CLOUD.md#dropbox), [Google Drive](CLOUD.md#google-drive) or [OneDrive](CLOUD.md#microsoft-onedrive). Use a separate confidential web registration for each environment. Enter the test redirect verbatim. No native client secret or app redirect is required.
3. Configure the isolated Worker through [Cloudflare's secret bindings](https://developers.cloudflare.com/workers/configuration/secrets/). The dashboard location is **Workers & Pages → notive-test → Settings → Variables and Secrets → Add → Secret** once that service exists. For first provisioning use an approved private secret store with the [Wrangler deployment interface](https://developers.cloudflare.com/workers/wrangler/commands/workers/). Only the owner should enter values. Never put them in a chat, issue, screenshot, command history, plaintext variable, `VITE_` value, browser bundle, device, vault or repository.
4. The isolated config needs `TOKEN_KEY`, a standard Base64 encoding of 32 random bytes, and an independent high-entropy `REVIEW_KEY` of 32–128 characters. Store encrypted recovery copies separately from the database. Each selected client ID and secret must be a complete pair. Omit unconfigured pairs. Existing bindings persist across updates. Remove retired credentials explicitly. Never substitute a guessed key for an existing one.
5. Keep **ACCESS_MODE** at **review** for the isolated service. In a fresh browser, verify the passphrase prompt at `/app/` and denial of unauthorised API access. After entry check `/readyz` and select the enabled provider. A review cookie lasts 12 hours. On Windows or Android use **Use my own server**, enter the isolated origin and approve the device code in the system browser. A gate cannot erase a copy already saved by a tester.
6. With approval for external testing, use the [interactive checks](CLOUD.md#required-live-checks) and sign in personally. Check the scope before confirming synthetic vault creation. Repeat for each provider, including two separate Microsoft account types. The [private results](CLOUD.md#isolated-service-results) cover three personal accounts. The organisation file test still requires an approved account.

| Console                                                                                           | Exact test callback                                               | Binding names                                     |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------- |
| [Dropbox](https://www.dropbox.com/developers/apps/create)                                         | `https://notive-test.plexpoint.uk/api/v1/cloud/dropbox/callback`  | `DROPBOX_CLIENT_ID` and `DROPBOX_CLIENT_SECRET`   |
| [Google](https://console.cloud.google.com/auth/clients)                                           | `https://notive-test.plexpoint.uk/api/v1/cloud/google/callback`   | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`     |
| [Microsoft](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) | `https://notive-test.plexpoint.uk/api/v1/cloud/onedrive/callback` | `ONEDRIVE_CLIENT_ID` and `ONEDRIVE_CLIENT_SECRET` |

The shared service uses the following active production redirects.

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
