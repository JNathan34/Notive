# Notive for Windows

Notive embeds the same Markdown workspace as the browser edition. Local vaults work without an account or a server. The installed app keeps its own working copies. Opening a website in a browser does not open the same local database.

## Install the Windows test build

1. Open **Settings → System → About** and look at **System type**. Choose `Notive_0.1.0_x64-setup.exe` for an Intel or AMD 64-bit PC, or `Notive_0.1.0_arm64-setup.exe` for Windows on Arm.
2. Use [Download Notive](https://notive.plexpoint.uk/welcome/download/) to get the matching installer and check its SHA-256 value under **Verify your download**. These builds are **unsigned**. Windows may warn about an unknown publisher. Stop if the source or checksum is uncertain. Leave Windows security settings enabled.
3. Run the installer for your Windows account. The first installation needs internet access if [Microsoft Edge WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) is missing. No Node.js, developer account or provider key is needed.
4. Launch **Notive**. Choose **Create a local vault** for an offline notebook or **Import an existing vault** for a ZIP. Start with a copy when evaluating a review build.

The Windows 11 x64 installer was exercised locally. The ARM64 package was built on x64 and inspected after extraction. A native ARM64 run is a separate acceptance check. Both use Tauri’s [32-bit NSIS setup launcher](https://v2.tauri.app/distribute/windows-installer/). The installed app is native to the chosen architecture.

Find web dependency notices under **Settings → About → Third-party notices**. These test installers also include Windows licence texts and the Rust dependency inventory in `%LOCALAPPDATA%\Notive\Notices`.

## The top bar

On Windows 11 the title bar follows your Notive theme. It matches the welcome screen, then the tabs when a vault is open. Choose **Settings → Appearance → System**, **Light** or **Dark**. Windows draws the controls, so you can drag the title bar, double-click it to maximise or restore and use the usual Snap menu. Windows contrast themes take priority. Older Windows versions can retain the system title colours. See [Windows title bar attributes](https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/ne-dwmapi-dwmwindowattribute).

## Work with a folder

Choose **Create a local vault → Use a folder on this device**, then select a dedicated local directory. An ordinary NTFS folder is a good choice. Check the proposed changes before approving them. A local save may still be waiting for a folder write. Open **Sync activity** to review that queue.

After reopening Notive, use **Grant folder access** in Sync activity and choose the same folder. Access is limited to the current process. Moving a vault to a different path requires a new connection. If a drive is missing, keep the local copy and reconnect the drive before syncing.

- Use portable, NFC-normalised names. Windows device names, links, junctions, cloud placeholders, multiple hard links, trailing spaces and reserved app directories are rejected or skipped. Keep attachments within 96 MiB each.
- A new file is staged, flushed and verified before it becomes visible at the requested path. Publishing a new file requires hard links. FAT and exFAT are unsuitable for this workflow.
- Close other editors while applying changes. A stale hash, locked file, read-only file or interrupted operation can block a write. Check the original file and resolve the cause before retrying.
- Before a replacement or deletion, the previous bytes are kept under `.vault/recovery/<operation>/<path>`. Moving a note publishes its destination first. An interruption can leave two copies.
- If Notive reports multiple links after a crash, stop writing to the folder. Copy it to independent storage, including hidden files. Inspect both the destination and any `.folio-*.tmp` files. Resolve the extra link on the copy only after verifying the contents. Reopen and check the copy before retiring the original.

The app opens folders through the [Windows picker](https://docs.rs/tauri-plugin-dialog/latest/tauri_plugin_dialog/struct.FileDialogBuilder.html) and keeps a [directory handle](https://docs.rs/cap-std/latest/cap_std/fs/struct.Dir.html) for each grant. Files are read relative to those handles. The app checks paths and versions again before changing data. A malicious local process with write access can still race the final operation. Protect the folder, its parent and the Windows account.

## Connect an account

Choose **Account → Continue in browser** to [create a Notive account or sign in](../../docs/GUIDE.md#your-notive-account). Check the domain, enter the eight digits displayed by this app and approve only your own request. Manage passkeys and recovery codes on the website. A Notive login leaves your vaults on this PC.

The review build checks [Notive’s hosted service](https://notive.plexpoint.uk) when you choose Google Drive, OneDrive or Dropbox. The shared site offers all three. Its [public tests](../../docs/CLOUD.md#public-service-results) used a web browser and two local client sessions. Live Windows browser handoff still needs its own check. Local vaults, ZIP imports and local folders work offline.

To use a provider through your own [configured server](../../docs/CLOUD.md), select the provider, choose **Use my own server** and enter its trusted HTTPS address. Choose **Use Notive’s hosted service** to return to the default. To store vaults directly on your own server, select **Self-hosted server** instead. Complete first-owner setup in a browser before pairing. The Windows app contains no confidential provider credentials.

Complete sign-in in the browser opened by Windows. Check the domain and account, then enter the eight digits shown in your own app. Never approve a code supplied by somebody else. The request expires after ten minutes. Return to Notive and select or create the vault.

The browser receives a short-lived request ticket. An independent proof stays in the app and is needed to collect the result over HTTPS. The Windows bridge accepts only a narrowly validated HTTPS pairing URL. External navigation and popups in the app are blocked. The installed app uses cookieless requests from `https://tauri.localhost` and keeps the short-lived session in Windows Credential Manager, scoped to the user, machine and server. It expires within twelve hours. Sign out in Sync activity to revoke it on this device. Local working copies remain on disk.

Synthetic HTTPS pairing verifies the server flow independently of live Google Drive, OneDrive and Dropbox consent. Check the [release record](../../docs/RELEASE.md) for tested providers and current availability.

## Back up, update or remove

Use **Export vault** regularly. Keep an independent copy off the working drive. Resolve missing or deferred attachments first. Test restoring the ZIP into a **new** vault. Local recovery copies and synchronisation alone cannot recover a lost disk.

Choose **Updates** on the welcome screen or **Settings → Check for updates**. The built-in updater checks signed records before offering a download or accepting a private installer from disk. See [the update guide](../../docs/UPDATES.md) for optional daily checks and offline updates. For the first upgrade from a build without this button, export each vault, finish pending sync, close Notive and run the newer installer for the same architecture and Windows user. Keep application data when prompted. Open the app, check the notes and re-grant folder access. Downgrades are blocked. If an update fails, keep the data directory and verified ZIPs, then reinstall a compatible build. Avoid opening a newer database with an older client.

The package retains the `local.folio.workspace` application identifier. Early development builds that used an HTTP WebView origin have separate browser storage. Export from the old build **before** replacing it, then import the ZIP in the HTTPS build.

Before uninstalling through **Settings → Apps**, sign out of connected servers and verify your backups. Removing app data can permanently erase local-only vaults.

See [building, testing and signing](BUILD.md) for release engineering instructions.
