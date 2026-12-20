# Notive for Android

This release targets Android phones and tablets, including Samsung Galaxy and Google Pixel devices. The earlier iOS project remains in source only.

## Try the Android review build

Use a spare device with Android 8.0 or newer, a current Android System WebView (120 or newer) and free space. Select **Download APK** on [the website](https://notive.plexpoint.uk/welcome/download/) and compare the SHA-256 checksum under **Verify your download**. This debuggable test build installs as **Notive Review** and uses a test signing key. Use sample data. The review package has its own app storage. Its signing certificate may differ between build machines or workflow runs.

1. Open the APK from **Downloads** in Samsung **My Files**, Google **Files** or your device’s file manager. If Android asks, allow that file manager to install this test build, then turn its install permission back off. Leave Play Protect enabled. If device policy or another protection blocks downloaded APKs, use an approved distribution channel. Keep those protections enabled.
2. Start with **Create a local vault**. No account or connection is required. Choose a name, keep the introductory note, tap **Edit** and write something recognisable. Tap **Done** beside the formatting buttons to bring the navigation back. Switch to **Read**, wait for the save to finish, close the app and reopen it in airplane mode.
3. To bring in notes, first ZIP a copy of the source folder with its relative paths intact. Use **Import an existing vault → Choose ZIP** and review warnings before importing as a new vault. **Attach files** in the editor opens the system picker. Choose up to 32 attachments per batch, up to 96 MiB each and 256 MiB in total.
4. Choose **More → Export vault** and save a new ZIP outside the app. For a recovery check, import that copy as a separate vault and verify a note and an attachment. Keep more than one dated backup, including one on a different device. A ZIP contains readable files.
5. Export before uninstalling, clearing app storage, changing between review and release builds or changing signing keys. If an update is refused, keep the old installation until the backup has been checked. Storage pressure can also remove local data. Reconnecting to a server alone cannot recover unsent work.

The APK is for private testing with synthetic files. Android Back dismisses the keyboard, an unchanged dialog or the file drawer first. Use the on-screen actions to finish or cancel an edited form. Back stays in the app during a pending save or export. Inside the Android file picker, Back cancels that document selection. At the top level, Back sends the app to the background.

Install only the review APK. The unsigned Android App Bundle is for future signing. The instrumentation APK is a test utility. See [store preparation](../mobile/store/README.md) for signing and approval steps.

## App updates

Choose **Updates** at startup or **Settings → Check for updates**. Follow the [update guide](UPDATES.md) for signed downloads, private installer files, offline checks and recovery. The review APK alone can request Android’s installation screen after checking a signed record, APK bytes, app ID, version and signer. It cannot silently grant permission. The Play edition has no APK installer or installation permission. No Play listing is live.

## Storage and sign-in

Local vaults work without an account or network. The default service is [Notive](https://notive.plexpoint.uk). Its [availability manifest](https://notive.plexpoint.uk/availability.json) reports hosted storage and passkeys. Google Drive, OneDrive and Dropbox are enabled. The [live file tests](CLOUD.md#public-service-results) used Windows, with separate Android pairing tests in a local environment. A real provider handoff through the Android system browser remains open. The Android app and browser keep separate local copies. Transfer a ZIP to move a copy between them.

To connect your own deployment, choose **Self-hosted server** under **Connect storage**. To use a provider configured by your own administrator, choose that provider and then **Use my own server**. Enter the trusted HTTPS server address. The deployment administrator must finish setup in the browser and [configure the provider callbacks](CLOUD.md) before enabling these connections. The app needs no developer keys.

For a configured server, follow these steps.

1. Check the server hostname shown in the app and the system browser. Authenticate with that server and the selected provider in the browser.
2. Enter the eight digits shown by the app only on that trusted site, then approve the intended account. Return to the app within ten minutes. If the app was terminated or the code expired, start again. Decline any request you did not start.
3. Choose the intended vault and check the sync view. Download any online-only attachments needed for offline work. Let queued edits finish after reconnecting, resolve conflicts explicitly and confirm the account before resuming. Mobile operating systems can suspend the app. Sync runs while the app is active and retries on return or reconnection. It has no continuous background guarantee.

The system browser receives an HTTPS pairing page with a short-lived ticket in its URL fragment. The separate proof stays in app memory. The browser authorises the pending request and the app polls the same server over TLS with both values. No custom URL scheme, loopback listener, embedded OAuth browser or client secret is needed. The app receives a revocable 12-hour session for that origin. Provider tokens stay with the server. Android encrypts and authenticates the session with an [Android Keystore](https://developer.android.com/reference/android/security/keystore/KeyGenParameterSpec) key and excludes the file from backup. Sign out before handing over a device and revoke a lost device from the account.

## Design and boundaries

[Capacitor 9](https://capacitorjs.com/docs/updating/9-0) packages the production React editor, Markdown parser, storage, offline queue and conflict handling together. The Android project shares those implementations with the web app and retains native control over navigation, transfers and credentials. The app opens the editor straight from the installed Android package. Launching it needs no network or service worker. A separate mobile lockfile keeps SDK dependencies out of the server and web workspaces.

- Local vaults use the persistent IndexedDB store in the installed app’s WebView sandbox. This is a working copy. The device lock and platform storage protections matter. Markdown files and exports are readable to whoever can access their storage.
- The privileged app origin is `https://notive.localhost`. Keep it stable across upgrades to preserve web storage. Its name is independent of the public server hostname. The server recognises this exact origin for device requests. Authorization still requires the session and vault permissions. Avoid wildcard CORS and opaque-origin exceptions.
- The bundle excludes service workers, marketing pages and maps. Its content policy blocks embedded frames, forms, third-party scripts and remote media. The native navigation handlers reject external pages, script URLs and popup navigation. Only the validated HTTPS pairing route can open the browser. The generic native HTTP and cookie plugins are disabled.
- Android uses the [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files) for individual selections and a new output document. No broad storage access is required. ZIP transfers create a copy and preserve the relative paths inside the archive.
- The archive reader limits imports to 60,000 entries, 512 MiB expanded and 96 MiB per file. Smaller exports are safer on low-memory phones. The app rereads and validates its backup before transfer. Native code stages bytes in bounded chunks, checks their order, size and digest and opens the picker after sealing the copy. Android reads back and verifies the destination. Some document providers may prevent this final check. If a provider refuses a write, the save is cancelled or the app closes mid-export, keep the source and prior backup. Save a fresh file locally, verify it by restoring and discard any partial copy only after checking.
- Android resizes the editor when the keyboard opens and accounts for system bars. The host emits `notive-resume` on return. Validate keyboard behaviour, display cutouts and rotation with both Samsung Keyboard and Gboard on real devices.

## Rebuild and test

The following steps are for maintainers. Use Node 26 and the checked-in lockfiles from the repository root. Run `npm run build` again after changing the website application, backend origin or brand. Android sync rebuilds the private mobile staging area from `apps/web/dist`.

Leave `VITE_HOSTED_ORIGIN` unset to use the public address in [the shared brand configuration](../packages/ui/brand.ts). A private build can override it with an approved public HTTPS origin at web build time. Never put credentials in this value.

```sh
npm ci --ignore-scripts
npm --prefix mobile ci --ignore-scripts
npm --prefix mobile audit --audit-level=high
npm --prefix mobile test
npm run build
```

For an additional browser-level integration test, provision Playwright Chromium on an isolated build machine and run `npm --prefix mobile run test:web`. It uses the actual staged editor under a synthetic native transport and an intercepted HTTPS fixture. It checks offline editing, restart, attachment bytes, ZIP restore in a fresh profile and pairing. It does not establish that device APIs or a live cloud account work.

### Android

Use JDK 25, the Android SDK with `platforms;android-37.0`, `build-tools;36.0.0` and platform tools, and the checked-in Gradle wrapper. Set `JAVA_HOME` and `ANDROID_HOME` for the build process. The platform and target are API 37 and the minimum is API 26. Review SDK terms with the responsible owner when setting up a new build host. On Windows use `.\gradlew.bat` in place of `bash gradlew`.

```sh
npm --prefix mobile run sync:android
cd mobile/android
bash gradlew --no-daemon :app:testDebugUnitTest :app:lintDebug :app:assembleDebug :app:assembleDebugAndroidTest :app:bundleRelease
"$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose app/build/outputs/apk/debug/app-debug.apk
node ../scripts/verify-android.mjs --current
node ../scripts/check-bundle.mjs
```

The [bundle check](../mobile/scripts/check-bundle.mjs) uses the [build tool classpath](../mobile/scripts/bundle-classpath.gradle) from the completed Gradle build. Run it after the first build has populated the Gradle cache. It runs offline, uses a temporary Android home, validates the unsigned AAB, selects APK splits for synthetic hardware profiles, compares every bundled web asset and checks the release activity, SDK and backup and cleartext settings. It also requires API 25 to be rejected. Temporary splits are unsigned and are discarded. To install on a device, use the review APK.

| Output under `mobile/android/app/build/outputs/`  | Purpose                                                     |
| ------------------------------------------------- | ----------------------------------------------------------- |
| `apk/debug/app-debug.apk`                         | Debug-signed review app, `io.github.jnathan34.folio.review` |
| `apk/androidTest/debug/app-debug-androidTest.apk` | Instrumentation companion from the same build               |
| `bundle/release/app-release.aab`                  | Unsigned release bundle, `io.github.jnathan34.folio`        |

Run the private **Mobile checks** workflow (`.github/workflows/mobile.yml`) only on an approved runner within its available allowance. Choose `platform=android` and `emulator=true` for an isolated Linux KVM emulator. The build artifact and the emulator evidence are separate. An uploaded APK alone does not establish an emulator pass. `emulator=false` stops at the package and build checks.

The device job runs on a fresh worker. To retry an infrastructure failure, set `review_run_id` to the completed build run ID from its Actions URL and leave `emulator=true`. The same private repository, branch and manual workflow are required. The job verifies the archive digest, individual checksums, package identifiers and matching certificates before installation. The results apply to the original package commit. A changed app needs a fresh build. The optional `capture_play=true` step uses a separate synthetic offline vault and requires a build that contains the [capture test](../mobile/android/app/src/androidTest/assets/play-story.js). Captures stay in private workflow artifacts for five days.

To repeat on a disposable target, enable debugging only on the test profile, disconnect other devices and verify its serial with `adb devices`. Use a fresh device with neither review package installed. Manually enable airplane mode, turn off Wi-Fi and unlock the screen. From the repository root run the relevant line below. Set the serial variables yourself, without including device identifiers in reports.

```sh
bash mobile/scripts/android-check.sh "$EMULATOR_SERIAL" emulator
NOTIVE_DISPOSABLE_DEVICE=yes bash mobile/scripts/android-check.sh "$TEST_PHONE_SERIAL" physical
```

The script refuses an existing review installation and retains the synthetic test vault. It checks origin handling, encrypted session separation, an offline edit in the real WebView, process termination, restart and activity recreation. It also checks native export cancellation and intercepts the system browser intent without contacting an account. Separately use the hardware checklist below. Disable debugging again when finished.

On Android 10 and later, the emulator also runs `documentRoundTrip`. This test supplies two temporary app-owned MediaStore documents at the Android picker boundary. It attaches a 432 KiB binary file, exports the vault, independently checks the ZIP’s Markdown, manifest and exact attachment bytes, and reopens the imported copy after activity recreation. It removes only the two test documents. The system file manager’s interface and third-party storage providers still need hands-on testing. A retry of an older APK that lacks this test reports the omission.

On a software-emulated Android CPU with no hardware acceleration, the instrumentation argument `-e notiveEmulation software` extends the WebView and UI deadlines. Real devices and normal emulators keep the normal limits. The same assertions, Android pointer events and keyboard input are used. Each tap requires a visible target under the measured point after scrolling. A successful emulator launch or process exit alone is insufficient. Require a passing instrumentation result for each named case.

### Check a specific APK on the build machine

With Chromium installed, JDK 25 available and a matching production web build, run this from the repository root. Point it at a trusted review APK.

```sh
node mobile/scripts/web-integration.mjs --apk mobile/android/app/build/outputs/apk/debug/app-debug.apk --store
```

The optional `--store` flag rehearses the journal, graph, search and tasks sequence without creating store images. Take the actual [listing screenshots](../mobile/store/README.md) on Android.

The [layout check](../mobile/scripts/resizing.mjs) sets 26px text, spaced sans serif, high contrast, reduced motion and dark mode. It enters Unicode offline, resizes a touch browser to a shorter viewport, scrolls the formatting strip, taps **Done** in landscape, checks the reader at phone and tablet sizes and reopens it offline. Browser resizing cannot verify a system keyboard, hardware rotation or TalkBack. The [instrumentation test](../mobile/android/app/src/androidTest/java/io/github/jnathan34/folio/DeviceChecks.java) uses an Android touch event for **Done** on compact screens.

The [package reader](../mobile/scripts/checked-package.mjs) checks each required file against the local mobile build before running its APK copy in a touch browser. A [JVM test](../mobile/scripts/ExportProbe.java) receives the editor's actual offsets and chunks and uses the production `ShellRules` and `StagedExport` classes. It interrupts a write, repeats the copy to a separate file, verifies its digest, refuses a changed readback and checks temporary file cleanup. The test then imports the separately written ZIP into two offline browser profiles. The picker, Capacitor transport, system bars and browser sign-in use fixtures. This check complements the instrumented Android run.

## Evidence for the private review

The [Android emulator run](https://github.com/JNathan34/Notive/actions/runs/49007802946) tested commit `69757d568053510f068f15b9fd9fb8e029f9fa4c` on Android API 36 with WebView 133. It verified the absence of an active route, an offline keyboard edit, a forced process stop and a successful reopen. Activity recreation, navigation restrictions, Android Keystore session separation, export cancellation and the browser intent also passed. The test intercepted external activities. No provider account was used. The four original store captures and offline screenshot in the handoff come from this run.

Build 3 uses [b8ef3d5](https://github.com/JNathan34/Notive/commit/b8ef3d547494055744ae026b8ff9de48fe9c5dfa). The [private record](review-0.1.0.sha256) covers the review APK, instrumentation APK and unsigned bundle. The local checks passed 16 mobile project cases and eight JVM cases. In a disposable offline Debian guest, Android 16 (API 36, ReDroid x86_64) ran the signed review APK with WebView 133. All five fresh-install tests passed, including navigation and Keystore access, creation, offline restart, document round trip and cancellation with browser handoff.

Bundletool 1.18.3 validated the unsigned bundle and chose the expected APK variants for API 26, 29, 33, 35, 36 and 37, covering 32-bit Arm, ARM64 and x86-64, seven locales and densities from 240 to 480 dpi. The 38 runtime assets and two Capacitor configuration files matched byte for byte in each selected base. Unsupported API 25 was refused. These checks cover package selection only.

The [packaged editor check](#check-a-specific-apk-on-the-build-machine) passed with all 34 web files from the current review APK. It verified three export chunks, a Unicode note and an independent 432 KiB attachment. Both the interrupted save and modified readback were rejected by the Java implementation. The restored copy reopened with the original bytes. In the browser rehearsal, 26 px text, high contrast, reduced motion, theme and saved edits survived viewport changes and an offline restart. **Done** remained reachable after the editor received focus in landscape. The store capture rehearsal visited all four views. Use the earlier emulator evidence above when identifying the supplied Android screenshots.

A separate emulator installed build 2, verified the signed build 3 record and APK, created a vault, replaced the app with build 3 and reopened the note without clearing data. The installer handoff test stopped at the Android activity boundary. ADB performed the separate in-place installation. The official API 35 virtual device did not finish a nested cold boot. Physical Galaxy and Pixel testing, live provider consent, release signing and store review remain open.

## Hardware and recovery checklist

Record the commit, build hash, Android and WebView versions, target type and observed result. Keep emulator, physical device, live account and synthetic fixture outcomes separate. A reference emulator does not establish Galaxy or Pixel hardware compatibility. Never record device serials, credentials, pairing codes or personal vault content.

- Install fresh offline. Create, edit, save, force-close, reopen, rotate, use large text, type near the keyboard edge and dismiss the keyboard. Check the status area, bottom controls, touch targets and TalkBack. Repeat with button and gesture navigation, split-screen and font scaling on a Pixel and a Galaxy.
- Import a synthetic ZIP containing Unicode paths, unknown frontmatter, a binary attachment and a note with CRLF line endings. Compare unedited file hashes after export and restore. Add an attachment using Files. Cancel the picker and simulate a write failure using disposable storage.
- Interrupt a staged export and restart. Keep the existing backup intact. Test an in-place upgrade signed by the same key and confirm the original vault reopens. A changed signing key requires a separate recovery plan.
- On an isolated HTTPS server, verify code rejection, cancellation, expiry, replay prevention, session revocation, browser return, reconnect after suspension and account switching. Use independent authorised test accounts for each provider. Simulate a second writer, a remote rename and an offline conflict. Check the review queue before accepting any destructive change.

See [validation notes](VALIDATION.md) for recorded evidence. The procedure above describes repeatable checks, independent of which devices and accounts were available for a given build.
