# Building and checking Notive on Windows

The supported packaging entry point is [desktop-build.ps1](../../scripts/desktop-build.ps1). It rebuilds the web app, uses the checked-in Cargo and Tauri CLI lockfiles, creates a current-user NSIS installer, checks the PE architecture and resources, verifies signing status and writes `SHA256SUMS`. No deployment, publishing, updater registration or signing credentials are involved in a review build.

## Native Windows toolchain

Use PowerShell 7.4 or newer, Git for Windows, Microsoft Edge, WebView2, Node 26.15.0 and npm 11.21.3. Follow [Tauri’s Windows prerequisites](https://v2.tauri.app/start/prerequisites/) for the C++ desktop workload, matching Windows SDK and Rustup. An x64 host targeting ARM64 also needs the ARM64 C++ tools. Start in a clean repository root on the matching host.

```powershell
$env:RUSTUP_TOOLCHAIN = '1.100.1-x86_64-pc-windows-msvc'
rustup toolchain install $env:RUSTUP_TOOLCHAIN --profile minimal --component rustfmt,clippy
rustc -vV
npm ci --ignore-scripts --no-fund --no-audit
npm --prefix apps/desktop/tools ci --ignore-scripts --no-fund --no-audit
npm --prefix apps/desktop/tools audit --audit-level=high
pwsh -File scripts/desktop-build.ps1 -Architecture x64
```

On a native ARM64 machine use `1.100.1-aarch64-pc-windows-msvc` and `-Architecture arm64`. To cross-build with MSVC from x64, add `rustup target add aarch64-pc-windows-msvc` to the x64 setup, then run the packaging script with `-Architecture arm64`.

The first build needs network access for dependencies and NSIS tooling. The web build runs from the repository root. Leave `VITE_HOSTED_ORIGIN` unset to reproduce this review build. The [shared brand settings](../../packages/ui/brand.ts) default to `https://notive.plexpoint.uk`. The app checks the live availability manifest when you choose a hosted provider. The shared service offers all three connections. Confirm the matching device code in the browser. Each provider also offers **Use my own server**. The dedicated **Self-hosted server** option always asks for an address.

For a separate distribution, set `$env:VITE_HOSTED_ORIGIN` to the operator’s verified public HTTPS origin before building. Every Vite variable is public. Keep provider secrets in the server environment. Test the availability response, server access from `https://tauri.localhost` and browser pairing before enabling a provider.

Native outputs are under `apps/desktop/src-tauri/target/release`. Cross-builds add the Rust target triple between `target` and `release`. The installer and checksum are in `bundle/nsis` below that directory. Build in an isolated checkout with the default target path. A repeatable build process does not imply byte-identical installers across machines or timestamps.

## GNU and LLVM alternative used for local verification

The private Windows 11 x64 builds used [Rust 1.100.1](https://www.rust-lang.org/tools/install) with the `x86_64-pc-windows-gnu` host and [aarch64-pc-windows-gnullvm](https://doc.rust-lang.org/rustc/platform-support/windows-gnullvm.html) cross-target. This path does not require a global Visual Studio installation. Verify each archive with `Get-FileHash` before extracting it into an empty tools directory.

| Archive                                                                                                                                                                                                            | SHA-256                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| [WinLibs GCC 16.2.0, MinGW-w64 14.0.0 UCRT r3](https://github.com/brechtsanders/winlibs_mingw/releases/download/16.2.0posix-23.1.3-14.0.0-ucrt-r3/winlibs-x86_64-posix-seh-gcc-16.2.0-mingw-w64ucrt-14.0.0-r3.zip) | `3c69305081e4a647144339a936244fcf7d3d9e558319e1ad7be2cd2886d4b6a1` |
| [LLVM-MinGW UCRT x64, 20261202](https://github.com/mstorsjo/llvm-mingw/releases/download/20261202/llvm-mingw-20261202-ucrt-x86_64.zip)                                                                             | `89853ceeae5863c9e69b13576d0da910b586aff5b250a3a4c2951cd71b497158` |

After the two locked npm installs above, set up the toolchain for this shell. Adjust `$tools` to your extraction directory. Keep the LLVM resource compiler first, while allowing the GNU host linker to resolve from WinLibs. This also handles checkout paths with spaces.

```powershell
$tools = Join-Path $env:LOCALAPPDATA 'NotiveBuild'
$llvm = Join-Path $tools 'llvm-mingw-20261202-ucrt-x86_64/bin'
$rc = Join-Path $tools 'rc'
New-Item -ItemType Directory -Path $rc -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $llvm 'windres.exe') -Destination $rc
$env:Path = "$rc;$tools\mingw64\bin;$llvm;$env:Path"
$env:RUSTUP_TOOLCHAIN = '1.100.1-x86_64-pc-windows-gnu'
rustup toolchain install $env:RUSTUP_TOOLCHAIN --profile minimal --component rustfmt,clippy
rustup target add aarch64-pc-windows-gnullvm
$env:CARGO_TARGET_AARCH64_PC_WINDOWS_GNULLVM_LINKER = (Get-Command aarch64-w64-mingw32-clang.exe).Source
$env:CC_aarch64_pc_windows_gnullvm = $env:CARGO_TARGET_AARCH64_PC_WINDOWS_GNULLVM_LINKER
$env:AR_aarch64_pc_windows_gnullvm = (Get-Command aarch64-w64-mingw32-ar.exe).Source
$env:RC_aarch64_pc_windows_gnullvm = (Get-Command aarch64-w64-mingw32-windres.exe).Source
$env:WINDRES_aarch64_pc_windows_gnullvm = $env:RC_aarch64_pc_windows_gnullvm
pwsh -File scripts/desktop-build.ps1 -Architecture x64
pwsh -File scripts/desktop-build.ps1 -Architecture arm64
```

Tauri 2.13 stages the native ARM64 WebView2 DLL when compiling with GNU-LLVM. Its default NSIS step omits that DLL on this target. The script separates building and bundling and maps the loader explicitly. Running `tauri build` directly for this target produces an incomplete installer. Both architectures keep the application manifest, including Common Controls v6, long-path awareness and per-monitor scaling. The GNU linker workaround in `build.rs` removes MinGW’s conflicting fallback manifest for this binary only.

## Include the 0.1.0 Windows review notices

Use the GNU and LLVM environment above. Copy the three companion files from the private Windows review package into `Windows` beside the checkout. Keep their names and bytes intact. The optional `-ReviewNotices` switch accepts a directory containing these files.

- `THIRD-PARTY-NOTICES.txt` indexes licence texts for the Windows Cargo graphs, installer, loader and compiler components.
- `RUST-DEPENDENCIES.csv` lists every Cargo.lock entry with target scope, licence declaration, registry source and available checksum.
- `Rust-standard-library-notices.html` is the Rust 1.100.1 toolchain’s original `COPYRIGHT-library.html`.

Run both commands from the repository root. The app’s web notices remain in Settings → About. The three additional files install under `%LOCALAPPDATA%\Notive\Notices`.

```powershell
$notices = (Resolve-Path -LiteralPath '../Windows').Path
pwsh -File scripts/desktop-build.ps1 -Architecture x64 -ReviewNotices $notices
pwsh -File scripts/desktop-build.ps1 -Architecture arm64 -ReviewNotices $notices
```

The [notice helper](../../scripts/desktop-notices.ps1) checks the application version, Cargo.lock hash and all three SHA-256 digests before staging copies under the ignored Rust target directory. The build runs `tauri build --no-bundle -- --locked`, then `tauri bundle --bundles nsis --config <JSON>`. The configuration maps each file to `Notices/<filename>` through `bundle.resources`. ARM64 adds its loader to that same map. The build checks the generated installer instructions. To verify installed bytes after a test installation, run the following in the same shell. For ARM64 inspection from x64, point `$payload` at a fresh directory containing the installer files extracted with 7-Zip.

```powershell
$payload = Join-Path $env:LOCALAPPDATA 'Notive'
foreach ($name in 'THIRD-PARTY-NOTICES.txt','RUST-DEPENDENCIES.csv','Rust-standard-library-notices.html') {
    $expected = (Get-FileHash -LiteralPath (Join-Path $notices $name) -ErrorAction Stop).Hash
    $actual = (Get-FileHash -LiteralPath (Join-Path $payload "Notices/$name") -ErrorAction Stop).Hash
    if ($actual -ne $expected) { throw "Notice mismatch for $name." }
}
```

The manual MSVC workflow builds test installers without this GNU-specific review pack. Before distributing another version or changing toolchains, refresh the inventory for the actual targets. Check source archives against Cargo.lock, collect their licence texts, include the exact Microsoft WebView2 SDK, NSIS and runtime notices, and review the resulting files before updating the pinned hashes.

## Checks and acceptance

Build 3 uses [b8ef3d5](https://github.com/JNathan34/Notive/commit/b8ef3d547494055744ae026b8ff9de48fe9c5dfa). Both private NSIS packages have [review digests](../../docs/review-0.1.0.sha256). The x64 installer upgraded the earlier Windows 11 installation. Native caption colours and controls, offline restart, folder writes, path restrictions, the OS credential boundary and ZIP recovery passed. Eleven Rust tests passed. The previous build in an isolated profile verified the signed record and matching x64 installer. Cancelling the native confirmation kept the app running. A separate in-place install exercised the upgrade. No installer has an Authenticode publisher certificate. Windows ARM64 execution is deferred by the owner.

Run from the repository root after building. The [manual workflow](../../.github/workflows/desktop.yml) selects `x64`, `arm64` or `both`, validates on matching hosts and retains private artifacts for five days. It uses a SHA-256-verified cargo-audit 0.23.0 binary. Review the runner quota before dispatch.

```powershell
$crate = 'apps/desktop/src-tauri/Cargo.toml'
cargo fmt --manifest-path $crate --all -- --check
cargo clippy --locked --manifest-path $crate --all-targets -- -D warnings
cargo test --locked --manifest-path $crate
cargo audit --file apps/desktop/src-tauri/Cargo.lock
```

After installing the reviewed package for the current Windows user, close the app and run the following. For a different architecture substitute its release directory and architecture label. For a static cross-package check, the last argument to the verifier can instead be a fresh directory containing the installer payload extracted with 7-Zip.

```powershell
node scripts/desktop-verify.ts x64 apps/desktop/src-tauri/target/release "$env:LOCALAPPDATA\Notive"
node scripts/desktop-test.ts
```

The installed test launches real WebView2 with disposable profiles. It uses [Playwright over a loopback debugging port](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/playwright) and Windows UI Automation limited to the launched process. Ordinary launches do not enable debugging. Keep the test session available for native dialogs.

- Rust covers path rules, file locks, read-only media attributes, stale hashes, hard links, binary and empty attachments, unknown frontmatter, Unicode, recovery and abrupt child-process exits at three write stages. It verifies session isolation and expiry in Credential Manager.
- The installed test covers offline notes, keyboard saves, dialog focus, local attachments, ZIP export and restore, real window resizing, emulated 150% display scale, cold restarts, Windows folder selection, denied access after release, wrong-folder rejection, a real NTFS junction, reviewed replacement and recovered bytes.
- HTTPS tests start a temporary Node/SQLite server and synthetic owner account. Only the test processes accept the temporary certificate’s public key. The test routes browser dispatch to a separate, disposable Edge profile, verifies a wrong code is refused and a correct code works, and checks bearer requests, session persistence and logout. No external cloud accounts are involved.
- Local paste tests inject a synthetic clipboard event to protect the operator's clipboard. Only the disposable hosted runner performs real cut and paste and asks the Windows shell to open a dummy pairing URL. Verify the full default-browser handoff on the release machine. A successful shell return alone does not prove browser consent.

The local dependency audit reported no known vulnerability and one [unmaintained chrono advisory](https://rustsec.org/advisories/RUSTSEC-2026-0543). The transitive lock entry was absent from the compiled Windows dependency graph. Recheck with `cargo tree --locked --manifest-path $crate -i chrono` on new targets and after dependency changes.

## Sign a release candidate

Use a controlled Windows release machine with the Windows SDK SignTool and a trusted code-signing key available through the current user’s certificate store. Hardware-backed keys can remain with their provider. Obtain the signing certificate thumbprint and public RFC 3161 timestamp endpoint from the issuer. Set the two environment variables in the signing shell and run the command below for each selected architecture.

```powershell
pwsh -File scripts/desktop-build.ps1 -Architecture x64 -CertificateThumbprint $env:NOTIVE_SIGNING_THUMBPRINT -TimestampUrl $env:NOTIVE_TIMESTAMP_URL
```

The [Tauri Windows signer](https://v2.tauri.app/distribute/sign/windows/) uses SHA-256. The script checks the signing identity, chain status and timestamp on the executable and installer. The SHA-1 thumbprint identifies the certificate, independently of the SHA-256 file digest. No private key, certificate archive or password goes in the repository or workflow.

Before distribution, verify the installed signed payload, default-browser consent, OS clipboard, physical display scaling, real upgrades with disposable data and a restore on both architectures. Confirm the licence and release notes with the owner. A successful unsigned build does not establish a trusted publisher or authorise publication.
