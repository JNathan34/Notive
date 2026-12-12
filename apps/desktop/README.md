# Desktop preview

The Tauri 2 host embeds the same frontend as the web edition. This code has not been compiled here. The web app and installed PWA are the primary targets. Do not use a live vault for first-build testing.

## Build a local binary

Install [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS, a current stable Rust toolchain and Node 26 with npm. Work from the repository root.

```sh
npm ci --ignore-scripts
cd apps/desktop
npm exec --yes --package=@tauri-apps/cli@2.13.0 -- tauri icon ../web/public/icon-512.png
npm exec --yes --package=@tauri-apps/cli@2.13.0 -- tauri build --no-bundle
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

The first Cargo resolution must be reviewed, audited and its `src-tauri/Cargo.lock` committed before release. Direct versions are pinned. Review the generated icon changes before staging. Use the manual desktop checks workflow only on runners available to your repository. No signing keys or auto-updater are configured. A local executable or a passing CI job alone does not establish platform support.

## Scope and recovery

Choose **Create a local vault → Use a folder on this device**. There are no shell, filesystem-plugin or network grants to the page. A [native dialog](https://docs.rs/tauri-plugin-dialog/latest/tauri_plugin_dialog/struct.FileDialogBuilder.html) opens a directory and the Rust host keeps a [directory capability](https://docs.rs/cap-std/latest/cap_std/fs/struct.Dir.html) for that session. Folder identities are derived from the canonical path. Reselect the same folder in Sync activity after restart. Moving the root requires a new connection. Users of the desktop preview should open the web edition in their system browser for remote and cloud connections. External web navigation and popups are disabled in this host.

The host accepts relative, portable UTF-8 names, rejects links and skips app state. It needs a filesystem with hard links and reliable rename behavior. It scans file hashes in the background, one file at a time, including attachments up to 96 MiB. It stores a backup under `.vault/recovery/<operation>/<path>` before replacing or removing a file. A move first creates the destination, then preserves and removes the original. Interruptions can leave both paths or a hidden `.folio-*.tmp` file. If the volume reports multiple hard links after a crash, stop all editors and copy the folder to separate storage. Inspect the hidden staged file and destination bytes before removing any extra links. Reopen the copy to verify recovery. A filesystem that lacks hard links cannot safely publish new files in this build.

Native file writes share the browser’s review requirement for outside edits. Recovery copies are readable and need independent backups. Protect the containing folder and its parent from other writers. Native folder names and hashes are saved in the device database only. A malicious process with local write privileges or simultaneous writes from unrelated editors remain outside these guarantees.

## Acceptance checks per OS and architecture

1. Build on the matching runner, inspect `rustc -vV` and the generated binary architecture. Run the Rust and JS tests.
2. Disconnect networking. Create a folder, add Markdown and an image, approve an edit, rename, restart, reselect the folder and compare the saved bytes.
3. Check missing permissions, a stale file, unusual Unicode names, hard links, full media and a crash at each write stage. Verify backups and delayed edits survive.
4. Test the native file picker, app-storage persistence, export downloads, clipboard, keyboard navigation, WebGL fallback, high DPI and accessibility with the OS webview.
5. Verify codesigning and installer integrity before distribution. Record results in the platform matrix.
