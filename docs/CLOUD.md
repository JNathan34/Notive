# Cloud storage

Open the [web app](https://notive.plexpoint.uk/app/) and check the status beside each provider. **Connect** opens the permissions summary. **Sign-in off** means the service has no connection for that provider. **Check status** means availability could not be confirmed. [Creating a Notive account](GUIDE.md#your-notive-account) leaves existing vaults on the device.

## Public service results

On 20 December 2026 [Notive](https://notive.plexpoint.uk/app/#account) opened all three production callbacks on its existing Cloudflare service. A new trial profile used one Google account, one personal Microsoft account and one Dropbox account. Each linked provider signed in independently after the browser signed out. The browser kept the same profile and three links across the web update. Two additional local clients used separate approved sessions on the same Windows PC.

| Provider     | Actual access                                        | Public checks and limits                                                                                                                                                        |
| ------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Drive | Files created by or explicitly granted to Notive     | 15 storage checks. A reviewed save and a rename in Drive reached both clients. An outside app can add a file that Notive cannot see.                                            |
| OneDrive     | The Notive application folder and background renewal | 15 checks with a personal account. Microsoft showed an unverified publisher. The [work or school account](#work-or-school-onedrive) required admin approval.                    |
| Dropbox      | Account identification and the Apps → Notive folder  | 16 checks including history. Development users are enabled. The [approval rules](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide) still apply. |

For each provider, the browser created a fresh folder and saved a multilingual Markdown note. Both clients verified the exact bytes and revision. After a separate rename at the provider, the browser showed one renamed file with the original text. Both clients read it again. One post-update OneDrive listing timed out. The browser and two further reads from each client succeeded. A regression test checks that a timed-out listing keeps unsent edits for retry.

Other new vaults tested a zero-byte note, a 12 MiB plus 17 byte attachment, Unicode, CRLF, moves, stale writes and a new listing. A verified independent copy restored a discarded note. After the first acknowledged part, the interrupted transfer resumed through a newly opened provider instance on the same PC. A stale peer write was refused and both edits were retained. The transfer check downloaded and compared five files at a fresh destination and checked the source again. It did not switch anyone’s primary vault. The two temporary sessions and the browser signed out. The trial account and provider links remain.

These checks cover personal accounts on one PC. They do not establish provider recycle-bin restore, real revocation, renewal after natural expiry, organisation policies, multi-device behaviour or native system-browser handoff. Keep an independent backup. No public installer, store listing or external review was submitted.

### Work or school OneDrive

On 20 December 2026 a separate organisation account reached Microsoft’s **Need admin approval** screen ([AADSTS90094](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-sign-in-unexpected-user-consent-error)). The public Notive session started signed out. The request used Microsoft’s account chooser, the registered public callback, delegated `Files.ReadWrite.AppFolder` and `offline_access`. Microsoft showed an unverified publisher. We chose **Return to the application without granting consent**. Notive stayed signed out. No work vault was created and no work files were accessed. This verifies one organisation’s restriction. Work or school file access is still unverified.

If you see the same prompt, stop and ask your organisation’s IT team to review the application. Keep work files in approved storage. Changing your personal account or repeating sign-in cannot grant your work account access. If your organisation permits a test, start signed out of Notive, choose **Sign in with OneDrive → Use another account** and use the approved test login. Use a new empty vault for the [file checks](#required-live-checks).

The app receives a provider name on a failed redirect. It cannot tell whether Microsoft required approval, the user cancelled or the request expired. **Review sign-in** shows permissions before another request. **Go back** closes the message. A valid refusal clears the matching sign-in attempt without unlinking an existing account.

## Isolated service results

On 20 December 2026, the [private HTTPS service](CLOUDFLARE.md#isolated-sign-in-review) used separate OAuth registrations. Two local clients with independent sessions checked the same account on this PC. All writes used new disposable vaults. Sign-in on a different deployment requires its own consent.

| Storage            | What the app can see                                         | Live results                                                                                                                                            |
| ------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dropbox            | Vaults inside one registered App Folder                      | Browser edit, external rename, 16 storage checks including history, recovery, resume, conflict and fresh copy passed. Development user limits apply.    |
| Google Drive       | Files this app created or was individually granted access to | Browser edit and provider-side rename, 15 storage checks, recovery, resume, conflict and fresh copy passed. Workspace policies vary.                    |
| Microsoft OneDrive | The signed-in user's application folder                      | Personal sign-in, edit, external rename, 15 storage checks, recovery, resume, conflict and fresh copy passed. Work or school access remains unverified. |

The storage checks included a 12 MiB attachment plus 17 bytes, Unicode and CRLF Markdown, a rejected stale update, move, zero-byte file and a final scan. Recovery recreated a trashed test note from a verified copy. Resume interrupted a device-to-service transfer after an accepted part and reopened it. For the conflict check, a second client attempted a stale write and both independent edits survived in the reconciled note. The same approved personal identities used separate app grants and profiles on the two deployments.

For Drive, compare [content revisions](https://developers.google.com/workspace/drive/api/reference/rest/v3/files) when available. Metadata changes can advance the general version counter without changing file bytes. All providers still require separate verification of revocation, external moves, trash recovery and device-specific behaviour where applicable.

## How a user connects

Disconnect can keep a local-only copy, or remove the server’s stored provider tokens when no other vault on that device uses the same account. Removing tokens stops matching backup jobs. If a passkey remains, users can still sign in with it. If the provider was a hosted account’s sole login, the server signs out all sessions and keeps a SHA-256 fingerprint of the provider type and account ID. A fresh sign-in with the same provider account can recover the server account and vaults. The fingerprint cannot call the provider. Disconnecting a secondary provider removes that login path. To delete your account, use Account before disconnecting or return with the same login, review any server vault transfers and confirm deletion.

Local vaults work without an account. On a configured hosted site, choose the storage provider, sign in on its official screen and review access. Select an existing app vault or create an empty one. Wait for the initial sync, then choose the **same account and vault** on your next device. Each device keeps a working copy. There are no developer keys for ordinary users to enter.

On a private installation, sign in to your server first. Its operator must have set up the provider. A missing connection option, a consent error or a restricted organisation account may need the operator's help. Keep your local copy while resolving access.

Markdown and attachments are readable by the storage provider. The server handling sign-in also processes file bytes during transfer and verification. It keeps account associations and encrypted provider tokens in SQLite. Uploads of 4 MiB or more can use [encrypted temporary storage](HOSTING.md#transfer-staging) with a one-hour expiry. Browser copies, exported ZIPs and provider files have no app-level end-to-end encryption. Provider tokens stay out of vaults, exports and MCP clients. The private Node server can also write readable backup ZIPs to a reserved provider folder. The Workers adapter supports live storage only.

## Operator configuration

The following setup is for a private server. For Cloudflare use the [isolated configuration](CLOUDFLARE.md#isolated-sign-in-review), skip private-server owner setup and use the exact test addresses there. The provider console fields below apply to both editions.

1. Use a dedicated test account and a separate registration for each provider. Set up the [server, persistent volumes and HTTPS proxy](HOSTING.md). Complete initial setup. Set `PUBLIC_ORIGIN` to the exact browser origin including any nonstandard port, without a path or trailing slash. Serve the app and `/api/v1` there. A static website alone cannot process these callbacks.
2. Replace `https://vault.example.com` with your approved test origin. From a checkout with dependencies installed, print **only** the redirect addresses. This command makes no provider calls.

```sh
npm run check:cloud -- --origin https://vault.example.com --show-redirects
```

| Service   | Server variables                               | Exact example redirect                                     |
| --------- | ---------------------------------------------- | ---------------------------------------------------------- |
| Dropbox   | `DROPBOX_CLIENT_ID`, `DROPBOX_CLIENT_SECRET`   | `https://vault.example.com/api/v1/cloud/dropbox/callback`  |
| Google    | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`     | `https://vault.example.com/api/v1/cloud/google/callback`   |
| Microsoft | `ONEDRIVE_CLIENT_ID`, `ONEDRIVE_CLIENT_SECRET` | `https://vault.example.com/api/v1/cloud/onedrive/callback` |

3. Register the matching redirect as a **web application** callback. Preserve the exact scheme, host, port and path. The server uses authorization code, S256 PKCE, offline access and a browser-bound, single-use state valid for ten minutes. Complete the flow on the original site in the same browser. Suppress request query strings, cookies, authorization headers and provider response bodies in logs.
4. Inject each selected pair into the server's private environment through the deployment secret store. Protect the server encryption key and back it up separately from the database. Recreate the service after changing its environment. Keep client secrets, tokens and signed URLs out of chat, browser bundles, native installers, screenshots and source control.
5. Leave `HOSTED_CLOUD` off for private servers. A hosted operator sets `HOSTED_CLOUD=true` **only** when prepared to accept new sign-ins through enabled providers. This opens enrolment and requires isolation, privacy and abuse controls. A provider linked to a password account does not grant administrator sign-in through the hosted flow.

### Dropbox

1. In [Create an app](https://www.dropbox.com/developers/apps/create), choose **Scoped access**, **App folder** and a unique test app name. Confirm the access type before authorizing. A scope string alone cannot prove this boundary. If the registration says Full Dropbox, create a separate App Folder app.
2. In the [App Console](https://www.dropbox.com/developers/apps), choose the app. Under **Permissions**, enable `account_info.read`, `files.metadata.read`, `files.content.read` and `files.content.write`. Submit changes. These cover the [user and file routes](https://github.com/dropbox/dropbox-api-spec/tree/main). No team-wide grant is needed.
3. In **Settings → OAuth 2 → Redirect URIs**, add the exact Dropbox callback. Enable **Allow public clients** because Dropbox also gates PKCE there. The broker requests offline code flow. Leave generated access tokens unused. Put **App key** in `DROPBOX_CLIENT_ID` and **App secret** in `DROPBOX_CLIENT_SECRET`. See [Dropbox OAuth](https://docs.dropboxapi.com/dropbox-api/docs/oauth).
4. Development initially permits the creating account. For another empty account, use **Settings → App configuration → Development users → Enable additional users**. Team policy can block consent. Before public release, add the app icon under **Branding** and request production status under **Settings**. Dropbox documents a ceiling of 500 linked development users. At 50 linked users a two-week window begins to obtain approval before new links freeze. Reviews generally start at 50, with an early-review request available. See the [production rules](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide).

Use an individual account or an authorised team member's own account. For shared storage, the free-space estimate uses [team usage and any enforced member limit](https://github.com/dropbox/dropbox-api-spec/blob/main/users.stone). Advisory limits can still generate warnings.

The adapter verifies file IDs, revisions and [content hashes](https://docs.dropboxapi.com/dropbox-api/docs/file-access). It checks deletion-aware folder cursors and rescans on ambiguous changes. Updates use the previous revision, deletes use `parent_rev` and moves recheck the source. A competing change can still arrive between that check and a move. History and recovery depend on the account's retention policy.

### Google Drive

1. [Create or select a project](https://console.cloud.google.com/projectcreate) and [enable Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com). In Google Auth Platform, set the app name, user support email and developer contact under [Branding](https://console.cloud.google.com/auth/branding).
2. In [Audience](https://console.cloud.google.com/auth/audience), select **External** and **Testing**, then add the isolated test users. An eligible Workspace-only deployment can use **Internal** for its own organisation. Check administrator restrictions separately. External testing with this scope generally has a [seven-day refresh-token lifetime](https://developers.google.com/identity/protocols/oauth2#expiration).
3. Under [Data Access](https://console.cloud.google.com/auth/scopes), add only `https://www.googleapis.com/auth/drive.file`. In [Clients](https://console.cloud.google.com/auth/clients), choose **Create client → Web application**, enter a name and add the exact Google callback under **Authorized redirect URIs**. Store **Client ID** in `GOOGLE_CLIENT_ID` and **Client secret** in `GOOGLE_CLIENT_SECRET`. See [consent setup](https://developers.google.com/workspace/guides/configure-oauth-consent) and [client creation](https://developers.google.com/workspace/guides/create-credentials).
4. Before publishing, check [Google's branding and domain requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification), including verified ownership, public homepage, support and privacy disclosures as applicable.

[Per-file visibility](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) matters even inside the app folder. Files added there through Drive or another app can be invisible. The current chooser lists app vaults and has no Google Picker for arbitrary existing folders. To import one, download a copy, import the folder or ZIP locally, then copy and verify it into a fresh destination.

Keep the original app registration when upgrading. The adapter locates the visible app folder by its [private app property](https://developers.google.com/workspace/drive/api/guides/properties), `folioHome`, even if the folder still uses the earlier product name. A missing folder is only created on explicit vault creation. The [reported storage allowance](https://developers.google.com/workspace/drive/api/reference/rest/v3/about) can describe a shared Workspace pool.

The adapter polls the [changes feed](https://developers.google.com/workspace/drive/api/guides/manage-changes), scans visible descendants and uses [resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads). Drive allows duplicate names. Resolve duplicates before continuing. Revision checks before the final upload cannot exclude a last-moment external overwrite.

### Microsoft OneDrive

1. In [Microsoft Entra app registrations](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade), select **New registration**, enter a name and choose **Accounts in any organizational directory and personal Microsoft accounts**. This covers both test audiences on the public `common` v2 endpoint. Under **Redirect URI**, choose **Web** and enter the exact OneDrive callback. Keep implicit grant off. See [registration instructions](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app).
2. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, select `Files.ReadWrite.AppFolder` and `offline_access`. Remove default `User.Read` if present on this dedicated registration. The broker uses the app folder's drive ID. It has no need for a user profile or drive-wide access.
3. Copy **Overview → Application (client) ID** into `ONEDRIVE_CLIENT_ID`. In **Certificates & secrets → Client secrets → New client secret**, set a description and expiry. Store the displayed **Value** in `ONEDRIVE_CLIENT_SECRET`. The Secret ID cannot authenticate. Record and rotate before expiry. This broker currently uses secrets. Review [Microsoft's credential guidance](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials) before production.
4. Test personal and work or school accounts independently. Microsoft describes both in its [app-folder guide](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder) and currently marks the [delegated permission](https://learn.microsoft.com/en-us/graph/permissions-reference#filesreadwriteappfolder) as preview. A tenant may require administrative approval or block the app. Record the result for that tenant.

The adapter anchors vaults beneath `/me/drive/special/approot`. The [delta permission table](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0) omits AppFolder. Where scoped delta is unavailable, the adapter scans paged children using the same permission. A denied folder listing stops sync. Notive uses a conditional [content upload](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0) through 10 MiB. Above that it requests an [upload session](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0). On personal OneDrive, session creation can return HTTP 400 with the app-folder permission. If that happens before any bytes have been sent, Notive checks the destination again and uses one conditional content upload within the Notive file limit. Permission failures, conflicts, rate limits and uncertain writes do not trigger this fallback. Device-to-server resume is separate.

Signed transfers receive no bearer token. The adapter checks [QuickXorHash](https://learn.microsoft.com/en-us/graph/api/resources/hashes?view=graph-rest-1.0) when supplied. This is a provider checksum. Notive independently compares SHA-256 digests during sync. Entity tags and a final revision check reduce races but cannot guarantee an atomic upload commit. This adapter does not expose quota or version history.

## Failure handling and migration

- Keep the app open during transfer. Background sync depends on the device. A file can be up to 96 MiB with the private server or 16 MiB with the shared Workers service. Keep a separate backup, including remote-only attachments.
- For expired access, reconnect the original account and vault. Check the exact origin, redirect, cookies, test-user list, organisation policy, grant and secret expiry. A different account needs a separate connection. If a listing appears empty or incomplete, pause changes and inspect the original files before retrying.
- Allow the provider's retry delay after throttling. Free storage after a quota error. Review conflicts before replacing anything. A lost final upload response can mean the file already arrived. Refresh and compare before retrying.
- For migration, finish sync, resolve conflicts and download a verified backup. Use **Add vault** for a new empty connected destination. Return to the original, choose **Copy to another storage location**, then **Copy and verify files**. Keep the source unchanged. Review the result and choose **Activate new vault** explicitly. Current files and folders transfer. Trash, history, credentials and AI permissions stay behind. Retain the original for recovery and switch other devices to the new destination.
- Before disconnecting, finish pending work and save any remote-only assets. A second local vault can still share a connection. Removing the server's stored link clears pending uploads and disables matching backup jobs. The provider keeps its files. To withdraw consent upstream, review [Dropbox Settings → Apps](https://help.dropbox.com/integrations/third-party-apps), [Google connections](https://myaccount.google.com/connections), [personal Microsoft permissions](https://account.live.com/consent/Manage) or [work or school My Apps](https://myapplications.microsoft.com/). An organisation administrator may have to revoke managed consent.

## What the local fixture verifies

[Provider guardrails](../tests/cloud-guardrails.test.ts) and [transfer tests](../tests/cloud-transfers.test.ts) model permission loss, incomplete pages, quota, throttling, checksum mismatches and interrupted upstream transfers. The [Dropbox](../tests/cloud-http.test.ts) and [Drive and OneDrive](../tests/tree-http.test.ts) checks run through the Fastify broker with synthetic OAuth and file services. The [Worker tests](../cloudflare/check.mjs) also run through local SQLite Durable Objects, including [signed transfers](../cloudflare/check-trees.mjs) and [review-gated callbacks](../cloudflare/check-review.mjs). The [operator check tests](../tests/provider-check.test.ts) exercise independent sessions, SQLite and a local storage restart. The [two-browser migration test](VALIDATION.md#migration-interruption-and-independent-backup) uses an actual self-hosted destination, including interruption, activation and a second offline backup. These test paths cannot establish real consent, app-folder boundaries, tenant support or provider recovery. See [validation history](VALIDATION.md).

## Required live checks

Use a dedicated, empty provider account and an isolated HTTPS test deployment. Avoid any account or installation with personal files. Install dependencies and run `npx --no-install playwright install chromium` on the test machine. Start with Dropbox, then perform the other runs separately. Substitute the approved origin.

```sh
npm run check:cloud -- --origin https://vault.example.com --provider dropbox --create-test-vault --extended
npm run check:cloud -- --origin https://vault.example.com --provider google --create-test-vault --extended
npm run check:cloud -- --origin https://vault.example.com --provider onedrive --account-type personal --create-test-vault --extended
npm run check:cloud -- --origin https://vault.example.com --provider onedrive --account-type work-school --create-test-vault --extended
```

Two optional flags add guided checks. Select them before starting the run.

- `--observe-rename` pauses so you can rename `Recovery.md` to `Observed rename.md` in the provider's own website. When the change is visible, type `CHECK RENAME`. The runner checks both the full listing and changes since the previous checkpoint, then verifies the file identity and bytes.
- `--disconnect-test-account` is for an initially empty test account with one provider and no server vaults. It asks for `DISCONNECT TEST ACCOUNT` at the end and checks the previous connection loses access. The provider keeps the test folders. This does not revoke upstream consent. Omit the flag to leave the connection in place for manual checks.

1. In the opened browser, sign in to the test site if needed, connect the provider and stop at the vault chooser. Check the official consent screen, identity and permissions. Type `CREATE TEST VAULT` in the terminal only after confirming the account. For the second window, use the same account and type `REOPEN TEST VAULT`. The OneDrive account type is an operator declaration. Confirm it independently. Use `--channel chrome` or `--channel msedge` for the corresponding installed browser if necessary. If policy blocks the test browser, respect it and run the equivalent checks manually.
2. The basic check creates a uniquely named folder, writes synthetic Unicode Markdown and binary data, edits and moves a file, checks stale update refusal, trashes a blank file and recreates a recovery note from verified bytes. `--large` adds a 12 MiB attachment and an interrupted 4 MiB staged transfer. `--extended` includes those checks, two sessions testing a stale edit and a second folder for an independent byte comparison. Allow about 32 MiB plus versions and trash. Test folders remain for inspection. A failed run can leave partial test data.
3. Inspect files, versions, trash and permissions independently at the provider. Restore from its trash. Change a synthetic file externally. Verify the next scan, nested moves, pagination, visibility boundaries, quota errors and a connection loss during provider upload. Observe an actual renewal after token expiry. Revoke consent, verify sync pauses and reconnect the same account. Confirm a different account cannot reuse the vault.
4. In the app, edit offline on two devices and resolve overlapping changes. Verify a restart and a fresh download. Perform the full migration above to a new destination and check the original again. Disconnect and confirm sync and matching backup jobs stop while files remain. The script exercises server APIs and a comparison copy. These manual steps establish user-facing conflict resolution, upstream recovery, activation and disconnection.
5. Record date, revision, platform, account type, observed capabilities, independent byte comparisons, failures and remaining gaps. Keep personal identifiers and credentials out of reports. Review and remove only your disposable test folders after collecting evidence. Keep each provider marked **unverified** until its real-account checks pass.
