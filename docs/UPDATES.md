# Updating Notive

[Download Notive test builds](https://notive.plexpoint.uk/welcome/download/) without an account. Version 0.1.0 build 3 is available for Windows x64, Windows ARM64 and Android. Choose **Verify your download** for SHA-256 values. These files are intended for testing with sample data.

On Windows or Android, choose **Updates** on the welcome screen or **Settings → Check for updates** in a vault. The panel shows the installed version, build number and edition. You can keep writing offline. No Notive account or storage connection is required.

**Moving from a build without that button?** Export a ZIP of each vault, finish pending transfers and close the app. Install the new test build over the previous one using the same Windows account and processor edition or the same Android review package and signer. Keep your app data. Confirm your notes are present before you remove any old copies. This first upgrade adds the update panel.

## Check and install

1. **Check the release.** Select **Check again** at any time. Turn on **Check automatically once a day** if you want a reminder while the app is open. This is off by default. A failed connection is shown separately from “You’re up to date”.
2. **Save your work.** Let edits and transfers finish, resolve failed saves and keep an independent [vault export](GUIDE.md#portability-and-recovery). Close other Notive windows. An update is never installed just because you opened the app.
3. **Choose your package.** For private builds, get the installer from the owner and select **Choose installer**. Keep the original filename. For a newer approved public build, use **Download update**. A device already running the same build stays current. The app checks the signed record, platform, size and SHA-256 digest before enabling installation.
4. **Confirm on your device.** On Windows, choose **Install and restart**, then confirm the native dialog. A successful install reopens Notive. On an Android review build, choose **Install update** and confirm with Android. If Android asks for permission to install from Notive, review the setting yourself and return to the app. Tap **Install update** again. You can turn that permission back off afterwards. A Google Play build can only direct you to its Play listing.
5. **Reopen and verify.** Check the build number and open the same vault, including an attachment. Keep the export until you have verified it. Closing the panel, cancelling a download or declining an installer leaves the current installation in place.

The update signature and the operating system’s publisher check are separate. The Windows review installers do not have Authenticode signatures. The review APK has a test identity. Keep Windows security, Play Protect and device policies enabled. The review APK has debugging enabled. Use sample data for testing.

## Without a connection

Copy the matching JSON record and installer to the device. Leave the file names intact. Open **Updates → Open offline update** after the check finishes. Select the JSON file first, then **Choose installer**. The record has to be for your exact edition and a newer build.

| Installed edition       | Update record         | Installer                          |
| ----------------------- | --------------------- | ---------------------------------- |
| Windows on Intel or AMD | `windows-x64.json`    | `Notive_<version>_x64-setup.exe`   |
| Windows on Arm          | `windows-arm64.json`  | `Notive_<version>_arm64-setup.exe` |
| Android test APK        | `android-review.json` | `Notive-<version>-review.apk`      |

An “unpublished” or already installed build needs no action. If a record fails verification, leave the current app installed. Request both files again from the owner. If Android reports a different signing identity, **do not uninstall to force the update**. Export first and obtain a build from the original signer. Keep the review and Play editions separate.

## Other editions

- **Website and installed web app.** In Settings check for updates while online. Save, close all Notive tabs and windows at that address, then reopen. Wait for **Ready offline**. Clearing site data can erase local notes.
- **Portable package.** Export first. Keep the old directory and follow [the portable guide](PORTABLE.md). Changing a browser profile or local address can open a different storage area.
- **Self-hosted server.** The owner controls the upgrade. Follow [the server backup and recovery procedure](HOSTING.md). An app update never replaces a private server or migrates its data.

## What the app checks

A check requests one public JSON file at `https://notive.plexpoint.uk/updates/v1/<edition>.json`. The host sees normal network information such as an IP address and the requested edition. Checks omit credentials, referrer, account ID, vault details and installed version. The device compares versions locally. The opt-in preference and last successful check time stay on that device.

Records use a pinned RSA-3072 public key and SHA-256. The release description and all package fields are signed as a single UTF-8 message. An update needs a higher build number and a version at least as recent as the installed version. Both the renderer and the native installer verify the record. A build can use a fixed Notive download path, a private file chosen locally or the official store. The record cannot specify commands, arbitrary URLs or filesystem paths.

Windows verifies again after writing to its own cache and holds the file against replacement through launch. The Android review app also compares the APK package name, version code, version name and signing certificates against the installed copy. The Play bundle omits the review installer and its permission. See the [Android package installation permission policy](https://support.google.com/googleplay/android-developer/answer/12085295?hl=en).

## Preparing the next build

The release owner runs these steps on the original Windows account. Anyone can build and test the client using the public key. Only the release owner can create a matching signed record.

1. Follow [release preparation](RELEASE.md) and increase [the shared build number](../packages/core/build-number.txt) once per release, even for a rebuild with the same visible version. Keep the Android signing identity stable. Complete any platform signing **before** recording hashes. Save the exact reviewed installer hashes separately.
2. Run `pwsh -File scripts/update-signer.ps1 -Action Check`. It verifies that the local Windows signing key matches the public key pinned in the clients. Use a fresh output directory and the original installers. Keep all credentials out of the repository.
3. Sign each approved record. The following example reads the reviewed hash from an existing checksum file. Supply a release note suitable for public display. Signing runs locally and uploads nothing.

```powershell
$kit = Read-Host 'Full path to the reviewed package folder'
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$records = New-Item -ItemType Directory -Path (Join-Path $kit 'Signed-Updates')
$notes = Read-Host 'Public release note, one line'
$targets = [ordered]@{
  'windows-x64' = "Windows/Notive_${version}_x64-setup.exe"
  'windows-arm64' = "Windows/Notive_${version}_arm64-setup.exe"
  'android-review' = "Mobile/Notive-$version-review.apk"
}
foreach ($entry in $targets.GetEnumerator()) {
  $file = Get-Item -LiteralPath (Join-Path $kit $entry.Value)
  $pattern = '^([a-f0-9]{64})  ' + [regex]::Escape($file.Name) + '$'
  $hashes = Get-Content -LiteralPath (Join-Path $file.DirectoryName 'SHA256SUMS')
  $match = @($hashes | Select-String -Pattern $pattern)
  if ($match.Count -ne 1) { throw 'Check the independently reviewed checksum list.' }
  $expected = $match[0].Matches[0].Groups[1].Value
  & ./scripts/update-signer.ps1 -Action Sign -Target $entry.Key -Package $file.FullName -ExpectedSha256 $expected -Notes $notes -OutputDirectory $records.FullName
}
Copy-Item -LiteralPath cloudflare/updates/android-play.json -Destination $records.FullName
node scripts/update-feed.mjs $records.FullName $kit
if ($LASTEXITCODE) { throw 'Stop and review the package checks.' }
```

4. Supply the verified private JSON files alongside their installers. Review the public notes, build and digest. Replace only the corresponding records in [the feed directory](../cloudflare/updates/) and run `npm run check:updates` after `npm run build`. Run the [Cloudflare checks](CLOUDFLARE.md) and inspect the staged changes. Deploy only the intended service configuration after approval. Publishing a record does not publish a private package.
5. Keep source, checksums, test evidence, installer identity and recovery instructions for each build. A corrective release gets a new higher build number. Reverting a feed cannot revoke files already copied to a device.

The private part is held by [Windows CNG](https://learn.microsoft.com/en-us/windows/win32/seccng/key-storage-and-retrieval) under this Windows user, marked non-exportable and restricted to signing. Protect access to that PC and account. Code running as the same user may be able to request signatures. Losing the Windows profile or signing key requires a separately trusted replacement installer with a new public key. Do not regenerate the key during normal builds. No private key, recovery phrase or Windows certificate belongs in these packages.

### Public test downloads

The owner approved only the three build 3 test installers. [The public records](../cloudflare/direct/) use `-Delivery direct` and identify those exact files. The [ordinary records](../cloudflare/updates/) keep private delivery for local builds and the offline review pack. Both sets leave Google Play unpublished. Installer bytes and private signing keys stay outside the repository.

For an approved successor, sign the two Windows records and the Android review record with `-Delivery direct` in a separate directory. Retain the unpublished Play record. Check all three files against the independently reviewed package list. Replace the public records only after approval. Run the [site release steps](CLOUDFLARE.md#site-updates) with the matching package directory. Only the public service receives download links. Each link, file size and checksum is derived from a verified record. The installer, signed record and checksum list ship in a single deployment.

Each installer must fit the [Cloudflare static file limit](https://developers.cloudflare.com/workers/platform/limits/). Use `-Target android-play -Delivery play` without an installer or hash only after Google Play actually offers that build. No Play listing is assumed.
