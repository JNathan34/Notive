# Connect your storage services

**For the owner of Notive.** People can create a Notive account with a passkey and use local vaults without registering an app. The account identifies them when they return. Signing in by itself leaves notes on their device. Each storage connection needs a separate registration and a successful test against the chosen service.

**20 December 2026.** The isolated [Notive Test service](https://notive-test.plexpoint.uk/app/) has separate registrations for Drive, OneDrive and Dropbox. Their sign-in requests passed endpoint, callback, scope, PKCE and browser-binding checks. All three personal accounts passed consent, external rename, interrupted transfer, recovery and two-client conflict checks. See the [test status](CLOUD.md) before using a provider. The public service also passed independent [new-account, sign-in and file checks](CLOUD.md#public-service-results).

The three public web registrations use the production callbacks below. Cloudflare holds three encrypted client pairs in the separate production environment. The separate production encryption key is in service. Preserve it and all six encrypted client settings. Do not repeat first-key preparation or use that earlier build for rollback. Test and public registrations use separate grants. Google uses an external audience. Dropbox remains in development with a limited number of users. No external review has been submitted.

**Rotate the public Microsoft credential before 18 June 2027.** Use the public Notive app and the encrypted production binding only. Confirm a new sign-in and renewal before retiring the old credential. Schedule the work with time for a rollback.

**Rotate the Microsoft test credential before 17 June 2027.** Create a replacement on the Notive Test app. Replace only the encrypted `ONEDRIVE_CLIENT_SECRET` binding on the private service. Verify a new sign-in and an existing link refresh before retiring the old value. Do not transfer the test credential to the public service.

Use an established owner account for each registration. Prefer separate empty accounts for testing. Use only new disposable vaults. Keep identifiers and secrets in approved private storage and enter them directly in the intended Cloudflare service. Keep all credentials and consent links out of messages and screenshots.

## Start with the test address

Use the **Web** client type for all three providers, including for desktop and Android. The system browser returns to the same HTTPS service. An eight-digit code confirms the device. No secret belongs in the app, a Markdown file or the browser. Copy just the address for your provider. Case and the final path matter. Leave off any trailing slash.

- [Google Drive](#google-drive) offers access to files the app creates or that are explicitly shared with the app.
- [OneDrive](#onedrive) uses one application folder. Personal and work or school accounts require separate checks.
- [Dropbox](#dropbox) uses one App Folder. Select that boundary when you create the app.

Use existing free access only. Stop at any request for a paid plan, billing details, a new subscription or broader file permissions. A registration can be prepared before the callback is online. Wait for the isolated service and access check before starting a sign-in.

## Google Drive

**Authorized redirect URI**

```text
https://notive-test.plexpoint.uk/api/v1/cloud/google/callback
```

1. [Create or choose a Google Cloud project](https://console.cloud.google.com/projectcreate) for **Notive Test**. Check the project selector when following these links. [Enable the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. In [Google Auth Platform](https://console.cloud.google.com/auth/branding), set **App name** to **Notive Test** and supply your support email and developer contact. Use a support address suitable for showing to users. For the authorised domain use `plexpoint.uk` if requested.
3. In [Audience](https://console.cloud.google.com/auth/audience) choose **External**. Keep publishing status at **Testing** and add the empty Google account as a test user.
4. Under [Data Access](https://console.cloud.google.com/auth/scopes) add only `https://www.googleapis.com/auth/drive.file`. Files placed in the same folder by other tools can remain invisible. Import a ZIP into a new local vault to bring existing files across. See [Google's scope guide](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
5. Open [Clients](https://console.cloud.google.com/auth/clients) → **Create client** → **Web application**. Use **Notive Test Web**. Add the address above under **Authorized redirect URIs**. Leave JavaScript origins blank. Save **Client ID** as `GOOGLE_CLIENT_ID` and **Client secret** as `GOOGLE_CLIENT_SECRET`.

Test with a personal account and a permitted Workspace account separately. Google's [testing expiry rules](https://developers.google.com/identity/protocols/oauth2#expiration) may require renewed consent after seven days. Check [brand and domain verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification) before moving to production.

## OneDrive

**Web redirect URI**

```text
https://notive-test.plexpoint.uk/api/v1/cloud/onedrive/callback
```

1. Use an existing eligible tenant where you can register applications. Check [Microsoft's prerequisites](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app). If you have only a consumer storage login or the tenant blocks registrations, leave OneDrive off until you have access.
2. In [Entra app registrations](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade), select **New registration**. Use **Notive Test**. Choose **Accounts in any organizational directory and personal Microsoft accounts**. Select **Web** and paste the address above. Leave implicit grant and public client flows disabled.
3. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, select `Files.ReadWrite.AppFolder` and `offline_access`. Remove any default `User.Read` on this dedicated registration. Use the [application folder](https://learn.microsoft.com/en-us/graph/onedrive-sharepoint-appfolder). Avoid application permissions, drive-wide access and tenant-wide consent.
4. Save **Overview → Application (client) ID** as `ONEDRIVE_CLIENT_ID`. In **Certificates & secrets → Client secrets → New client secret**, enter **Notive Test Web**, choose an expiry and store the displayed **Value** as `ONEDRIVE_CLIENT_SECRET`. The Secret ID is a reference only. Record the expiry privately and rotate before that date.

Test once with personal OneDrive and once with an authorised work or school user. Check creation, listing and large files for each audience. The [public work or school trial](CLOUD.md#work-or-school-onedrive) stopped at administrator approval. A blocked tenant or an unsupported operation remains unavailable. Keep the delegated permissions unchanged. [OneDrive details](CLOUD.md#microsoft-onedrive) cover the fallback when change tracking is unavailable.

## Dropbox

**OAuth 2 redirect URI**

```text
https://notive-test.plexpoint.uk/api/v1/cloud/dropbox/callback
```

1. Open [Create an app](https://www.dropbox.com/developers/apps/create). Choose **Scoped access → App folder** and a unique name such as **Notive Test** with your own suffix. Double-check the App Folder choice before creating the registration.
2. In the [App Console](https://www.dropbox.com/developers/apps) open the app. Under **Permissions**, select `account_info.read`, `files.metadata.read`, `files.content.read` and `files.content.write`. Submit the changes.
3. In **Settings → OAuth 2 → Redirect URIs**, add the address above. Enable **Allow public clients** for the [PKCE flow](https://docs.dropboxapi.com/dropbox-api/docs/oauth) where offered. Leave generated tokens unused. Save **App key** as `DROPBOX_CLIENT_ID` and **App secret** as `DROPBOX_CLIENT_SECRET`.
4. To use a separate empty tester, check **Settings → App configuration → Development users → Enable additional users**. Keep this registration in development. Check the actual App Folder boundary and the [production review rules](https://docs.dropboxapi.com/dropbox-api/docs/developer-resources/developer-guide) before public distribution.

## After registration

**You can stop here** once you have the test registration and have saved the two values securely. The only information needed to coordinate the next step is the provider name and whether the registration is ready.

The isolated service uses `notive-test.plexpoint.uk`. Follow the [Cloudflare handoff](CLOUDFLARE.md#isolated-sign-in-review) to confirm the hostname, free plan, isolated storage, access gate and separate recovery keys. After provisioning, the owner enters the matching pair as **Secret** bindings in **Workers & Pages → notive-test → Settings → Variables and Secrets**. Keep these values off the public account service and the personal server. Never reuse development credentials for production.

- If consent reports a redirect mismatch, compare the **Web** callback above character for character and check which project is selected.
- If access is refused, check the approved test user, tenant policy, requested permissions and secret expiry. If the permissions shown are broader than those above, cancel.
- If the app cannot see an expected vault, confirm the registration, account and folder before writing. Keep the original copy intact. A different registration can have a different view of storage.
- For [real-account checks](CLOUD.md#required-live-checks), use the local test runner only when the operator authorises external testing. Review consent personally in a browser. Test with disposable files, compare independent downloads and verify revocation. The storage service and transfer server can read file contents.

## Active public callbacks

These callbacks are registered and live for Notive. Preserve each production application and the corresponding encrypted credentials across upgrades. For a new deployment, register separate clients and test them on that deployment before allowing users to connect. Keep the private service and its callbacks separate.

| Service      | Production web redirect                                      |
| ------------ | ------------------------------------------------------------ |
| Google Drive | `https://notive.plexpoint.uk/api/v1/cloud/google/callback`   |
| OneDrive     | `https://notive.plexpoint.uk/api/v1/cloud/onedrive/callback` |
| Dropbox      | `https://notive.plexpoint.uk/api/v1/cloud/dropbox/callback`  |

Use **Notive** as the product name, subject to the provider's naming rules. Check the [homepage](https://notive.plexpoint.uk/), [support page](https://notive.plexpoint.uk/welcome/support/), [privacy information](https://notive.plexpoint.uk/welcome/privacy/) and [terms](https://notive.plexpoint.uk/welcome/terms/) before submitting them for review. The Google registration uses the approved support email. Review which contact details to show on the site and approve the legal text before a wider release.

Personal installations use their own registrations and exact hostnames. See [private server setup](CLOUD.md#operator-configuration).
