# Android store preparation

Private submission draft. No listing, signing identity, availability date, privacy label, licence or price has been selected on behalf of the owner. The product name is Notive. Verify rights to the name, supplied artwork and included components before distribution. Keep `io.github.jnathan34.folio` stable after registration. The Android `.review` app is a separate test package.

## English listing draft

| Field                  | Draft                                                                     |
| ---------------------- | ------------------------------------------------------------------------- |
| App name               | Notive                                                                    |
| Category               | Productivity                                                              |
| Play short description | Write and link Markdown notes offline. Keep a portable copy of your work. |
| Initial release notes  | Create local vaults, link notes, attach files and restore a ZIP backup.   |

**Description**

Capture a thought on the train, keep a project notebook or bring a collection of Markdown files together. Start a vault on your phone and write without an account or internet connection.

Switch between editing and reading. Connect ideas with links, find related notes through backlinks and search across a vault. Add files from your device and keep the attachments you need available offline.

Import an existing ZIP as a separate vault. Export a new copy of your Markdown and attachments to a location you choose. Keep a dated backup somewhere outside the app before changing devices or clearing app data.

**Optional service paragraph**

Only include this paragraph once the selected deployment has passed end-to-end account and recovery checks.

> Connect to a compatible Notive server to work across devices. The app opens your browser for sign-in and checks for changes when you return. Check sync status and review conflicts before choosing what to keep.

List an individual cloud provider only after the deployed service, permissions, production registration, account disconnection and live tests have been approved. Keep review access details, one-time codes and account credentials outside these files and screenshots.

## Graphics and capture plan

- [Android listing icon](play-icon-512.png) is the supplied 512 × 512, 32-bit PNG. Preview its edge treatment in the Play Console before approval. The adaptive launcher resources live in [Android resources](../android/app/src/main/res).
- [Feature banner](play-feature-1024x500.png) is 1024 × 500, 24-bit RGB. Regenerate it using `node mobile/scripts/store-art.mjs` from the repository root with the pinned web dependencies and Playwright Chromium. It combines the supplied [wordmark](wordmark-light.png) with the application’s own vector landscape and bundled font.
- Capture store screenshots directly from the approved native build with a synthetic itinerary or research notebook. Capture in a clean test profile with no notifications, account names, sign-in screens or personal notes. A browser preview and a graphic of a phone cannot establish native behaviour. Keep the original captures and record the build hash and device class privately.

| Frame | Reproducible screen                                                        | Suggested caption   |
| ----- | -------------------------------------------------------------------------- | ------------------- |
| 1     | Open the synthetic field notebook with an edited Markdown note and heading | Write offline       |
| 2     | Open the linked notebook in the graph view                                 | Follow a thought    |
| 3     | Search for a phrase that appears in at least two notes                     | Find the right note |
| 4     | Open the task list compiled from the notes                                 | Keep track of tasks |

For a private capture, select `platform=android`, `emulator=true` and `capture_play=true` in **Mobile checks** on the approved commit. The test creates the **Field notes** vault through the installed editor, writes seven linked notes and captures the app window with Android PixelCopy. It refuses online devices, physical devices, non-review installations, an existing session file or a visible sign-in screen. Review the four JPEG files from `android-play-<commit>` before using them. A run with `npm --prefix mobile run test:web -- --store` rehearses the interaction sequence in a browser without taking screenshots.

Capture the phone and tablet layouts separately on a clean Android test device. For Google Play, target four real portrait phone frames at least 1080 pixels wide. Check the [Google Play asset rules](https://support.google.com/googleplay/android-developer/answer/9866151?hl=en) for accepted dimensions and format.

## Owner review before any submission

1. Confirm the publisher, owned app identifiers, territories, licence, support contact, public support page, privacy policy and deletion route for each account type. Verify every URL outside the development network. Review content rating, encryption declarations, component notices and any jurisdiction-specific requirements.
2. Trace the actual build and deployment, including SDKs, access logs, crash reporting, user content, attachments, identifiers, authentication data, cloud processing, retention, deletion and any optional AI access. The local editor can operate without an account. A connected server and the selected provider may process readable content. Exported archives are readable. Do not infer a blanket “no data collected” answer from offline availability. Complete [Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) against the final service.
3. Complete the [device and recovery matrix](../../docs/MOBILE.md). Verify offline launch, backgrounding, app restart, keyboard and safe areas, import/export, permission denial, account expiry, conflict recovery and upgrade from the previous signed build. Provide reviewers a dedicated synthetic account through the store’s secure review fields if needed. Explain how to start in local mode and repeat the ZIP restore test.
4. Obtain separate approval for each external upload, distribution track and public release. Keep private signing material, upload certificates, provisioning profiles and service credentials outside version control. Keep the review APK private.

## Android release path

Increment the [shared build number](../../packages/core/build-number.txt), which supplies `versionCode`. Follow the [update guide](../../docs/UPDATES.md) and choose `versionName` in [app/build.gradle](../android/app/build.gradle). Build the final web payload with the approved public HTTPS origin and synchronise Android. Review the merged release manifest, generated permissions and asset contents. Build the release bundle from the reviewed commit. In Android Studio use **Build → Generate Signed Bundle / APK → Android App Bundle**, select the release target and the approved upload key from protected storage. Save the signed bundle outside the repository and verify the certificate against the approved fingerprint. Follow [Android signing guidance](https://developer.android.com/studio/publish/app-signing) for Play App Signing and key custody. Do not create or enrol an account automatically.

After approval, validate the signed AAB through Google Play internal testing. Install Play-generated APKs on fresh phone and tablet profiles, then exercise an in-place update and restore. Keep the prior compatible release and backups. Prefer a higher-version corrective build if a release must be reversed. Review the pre-launch report before requesting any wider rollout.
