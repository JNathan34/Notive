# Cloud storage

**Release gate.** Dropbox, Google Drive and OneDrive have server-side API adapters and contract tests with simulated HTTP responses. None has been verified against a real account. There is no public Folio deployment. These instructions are for an operator preparing an isolated test. Keep registrations disabled on a production system until each provider has passed the checks below.

## How a user connects

On a configured site, choose a provider on the welcome screen. Complete the provider's own sign-in and consent screen. Choose a visible application vault or create an empty one. After initial sync, open the same site on another device and choose the same account and folder. Each browser keeps its own working copy. Existing local vaults remain separate unless you explicitly start a migration.

For a private server, sign in to that server first. For a hosted edition the **operator** registers the applications once, configures HTTPS, completes setup and sets `HOSTED_CLOUD=true`. That switch allows user sign-in with a registered storage provider without a Folio developer account. It opens an enrolment path. Review abuse limits, privacy and tenant isolation before enabling it. A provider identity bound to a password account cannot log into that administrator account through the hosted path.

The broker processes note contents and attachments during upload, download and verification. It keeps encrypted tokens and account associations in SQLite. For uploads of at least 4 MiB it can temporarily store encrypted chunks for resumption. These expire after one hour. See [transfer staging](HOSTING.md#transfer-staging). Browser working copies, canonical Markdown and ZIPs are readable to their respective storage operators. This is not end-to-end encryption. The app does not share provider tokens with MCP clients. A server backup destination receives ZIP archives in a separate reserved folder and cannot act as the primary vault.

## Operator configuration

Set the exact HTTPS `PUBLIC_ORIGIN` and replace `vault.example.com` below. Use confidential **web** registrations with authorization code, PKCE S256, offline access and an exact redirect. Configure both variables in each selected pair on the server only. Restart after changes. The app uses provider endpoints with OAuth state and a browser-bound ten-minute authorization window. Do not put a secret in browser code, an issue, a vault or a screenshot.

| Service   | Server variables                               | Exact example redirect                                     |
| --------- | ---------------------------------------------- | ---------------------------------------------------------- |
| Dropbox   | `DROPBOX_CLIENT_ID`, `DROPBOX_CLIENT_SECRET`   | `https://vault.example.com/api/v1/cloud/dropbox/callback`  |
| Google    | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`     | `https://vault.example.com/api/v1/cloud/google/callback`   |
| Microsoft | `ONEDRIVE_CLIENT_ID`, `ONEDRIVE_CLIENT_SECRET` | `https://vault.example.com/api/v1/cloud/onedrive/callback` |

### Dropbox

Create a scoped app in the [Dropbox App Console](https://www.dropbox.com/developers/apps). Select **App folder** at creation and use the app key and secret. The broker requests `account_info.read`, `files.metadata.read`, `files.metadata.write`, `files.content.read` and `files.content.write`. Set the exact redirect and enable test accounts. The app-folder boundary is a registration choice and cannot be proven solely from a token's scope string. Inspect it before authorizing. Do not use a Full Dropbox app. Review the [OAuth guide](https://docs.dropboxapi.com/dropbox-api/docs/oauth) and [file access guide](https://docs.dropboxapi.com/dropbox-api/docs/file-access) before transition to production status.

The adapter uses provider file IDs and revisions, conditional content updates, download and upload content hashes, a paginated folder cursor and the revisions endpoint. Ambiguous path-only deletions trigger re-enumeration. Moves recheck the old revision but cannot prevent a competing writer between check and move. Deletion uses a parent revision. Test recovery within the provider account's retention policy. Individual transfers use the small upload endpoint within Folio's file limit.

### Google Drive

Enable Drive API v3 in a dedicated Google Cloud project. Configure branding, support contact, audience, consent, privacy disclosures, domains and test users as applicable. Create a web application credential and the redirect above. Request only [`drive.file`](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). The integration creates or finds a visible folder using an app property, and each vault is a child of that folder. It tracks stable IDs, pages through [the changes feed](https://developers.google.com/workspace/drive/api/guides/manage-changes), enumerates the permitted tree after change signals and uses resumable upload sessions. An invalid cursor forces a new scan. Check the current [verification requirements](https://support.google.com/cloud/answer/13463073) for the configured audience and scopes before publishing. Testing-mode credentials can have short-lived refresh access. See [Google's expiry conditions](https://developers.google.com/identity/protocols/oauth2#expiration).

Files placed in this folder by another application can be invisible to the restricted grant. To bring those files in explicitly, download or locally sync a copy, import its folder or ZIP as a separate vault, then use copy and verify into a fresh cloud destination. Direct Google Picker selection of external files is pending. Avoid two independent editors during upload. Drive allows duplicate names and the current adapter does not claim an atomic per-revision overwrite guarantee. Duplicate paths stop reconciliation.

### Microsoft OneDrive

Register a web application in Microsoft Entra and choose an audience compatible with the common v2 endpoint. Use a client secret **value** and an exact web redirect. Request delegated `Files.ReadWrite.AppFolder` with `offline_access`. Review [Microsoft's app-folder documentation](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder). The adapter verifies the drive ID through `/me/drive/special/approot` and stays under that application folder. Test personal and managed work or school accounts separately. A tenant policy or unsupported account can block access.

The [Graph delta permission table](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0) does not list AppFolder as a sufficient grant. The adapter probes delta and falls back to paged child listings with the same permission where supported. It never requests drive-wide access as a fallback. It passes entity tags to conditional operations, checks the old revision before the final upload fragment and verifies the result. An upload session is not a proven compare-and-swap at commit. The capability is conservatively classed as preflight. Quota and version history are not exposed by this adapter. Do not broaden consent to make a failed test pass.

## Failure handling and migration

Keep the app open during a transfer. Mobile background work depends on OS scheduling. Sync resumes when the app becomes active. For access errors check the canonical origin, return URL, selected test user, account restrictions, cookies, grant expiry and requested scopes. Reconnect the original provider identity. A different account must have its own vault. For 429 or transient service failures allow the retry delay. Free storage and retry for quota failures. Inspect a paused plan before authorizing unexpected replacements. An empty or incomplete remote folder must be investigated before resuming.

To move a vault, complete sync and download a verified local backup. Start transfer to a **new empty destination**. Inspect the copied paths and checksums. Explicitly activate the verified copy. Retain the original for recovery and reconnect other devices to the new location. Do not point the old and new engines at the same tree. To disconnect, resolve pending uploads and download any remote-only assets first. Disconnect removes the stored provider connection and disables matching backup jobs. Revoke application access at the provider too. Neither action deletes provider notes.

## What the local fixture verifies

The [Dropbox exercise](../tests/cloud-http.test.ts) routes the storage check through the actual Fastify broker. An in-memory [App Folder fixture](../tests/dropbox-fixture.ts) responds to the OAuth and Dropbox requests. It tests state reuse, renewal, revision checks, a Unicode move, history, binary staging, a zero-length file, trash and disconnection. It cannot establish which scopes a real account will receive or how the service will behave under load. Google and Microsoft still need independent account tests. See [validation](VALIDATION.md#r4-server-and-transport-checks).

## Required live checks

1. First validate Dropbox end to end. Use a separate app and an empty test account on an HTTPS test deployment. Install dependencies and run `npx playwright install chromium`. In an interactive terminal run the following command, substituting the test origin.

```sh
npm run check:cloud -- --origin https://vault.example.com --provider dropbox --create-test-vault
```

2. Complete sign-in in the browser and stop at the vault chooser. The tool requires a typed confirmation before creating a new random test folder. It writes a Unicode Markdown file with CRLF, tests stale revision rejection and a move, uploads binary data, then trashes one disposable zero-byte file. It leaves the test vault for inspection. The optional `--large` flag uses just over 12 MiB.
3. Independently inspect the provider folder, versions, trash, file bytes and app permissions. Test pagination, token expiry and reconnect, permission loss, full storage, interruption, edits on two devices, a competing external change and a provider migration. Verify the old copy remains intact. Record account type, date, app revision, observed capabilities and failures without personal identifiers.
4. Only after this passes, repeat with `--provider google` and `--provider onedrive`, new registrations and independent accounts. Verify restricted file visibility for Drive and delta fallback for Graph. Check managed tenant consent separately. Do not record an emulator success as a live pass.
