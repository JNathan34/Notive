#Requires -Version 7.4
[CmdletBinding(DefaultParameterSetName = 'Review')]
param(
    [ValidateSet('x64', 'arm64')]
    [string]$Architecture,

    [ValidateNotNullOrEmpty()]
    [string]$ReviewNotices,

    [Parameter(Mandatory, ParameterSetName = 'Signed')]
    [ValidatePattern('^[a-fA-F0-9]{40}$')]
    [string]$CertificateThumbprint,

    [Parameter(Mandatory, ParameterSetName = 'Signed')]
    [uri]$TimestampUrl
)

# Build the package, never install it. Signing relies on the Windows provider
# for the current user's key, including hardware-backed keys. No PFX handling.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (-not $IsWindows) { throw 'Run this build on Windows.' }
$sign = $PSCmdlet.ParameterSetName -eq 'Signed'
$desktop = Join-Path $PSScriptRoot '../apps/desktop'
$previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
if ($ReviewNotices) { $ReviewNotices = (Resolve-Path -LiteralPath $ReviewNotices).Path }
Push-Location -LiteralPath $desktop
try {
    $rust = rustc -vV
    $triple = ($rust -match '^host: ') -replace '^host: ', ''
    if ($rust -notcontains 'release: 1.100.1' -or -not ($triple -match '^(x86_64|aarch64)-pc-windows-(msvc|gnu|gnullvm)$')) {
        throw 'Use Rust 1.100.1 with a Windows x64 or ARM64 host toolchain.'
    }
    $native = if ($triple -match '^aarch64-') { 'arm64' } else { 'x64' }
    if (-not $Architecture) { $Architecture = $native }
    $Architecture = $Architecture.ToLowerInvariant()
    $cli = 'tools/node_modules/@tauri-apps/cli/tauri.js'
    if (-not (Test-Path -LiteralPath $cli)) { throw 'Run npm ci for the repository and apps/desktop/tools first.' }
    $config = Get-Content -LiteralPath 'src-tauri/tauri.conf.json' -Raw | ConvertFrom-Json
    $workspace = Get-Content -LiteralPath '../../package.json' -Raw | ConvertFrom-Json
    $manifest = Get-Content -LiteralPath 'src-tauri/Cargo.toml'
    if ($config.version -ne $workspace.version -or $manifest -notcontains ('version = "' + $config.version + '"')) {
        throw 'Align the application version in package.json, Cargo.toml and tauri.conf.json.'
    }
    $flags = @('--ci', '--no-binary-patching')
    $target = $triple[0]
    $release = 'src-tauri/target/release'
    if ($native -ne $Architecture) {
        if ($native -ne 'x64') { throw 'Build x64 packages with the Windows x64 toolchain.' }
        $target = if ($triple -match '-msvc$') { 'aarch64-pc-windows-msvc' } else { 'aarch64-pc-windows-gnullvm' }
        $flags += @('--target', $target)
        $release = "src-tauri/target/$target/release"
    }
    if ($sign) {
        if (-not $TimestampUrl.IsAbsoluteUri -or $TimestampUrl.Scheme -notin 'https','http' -or
            $TimestampUrl.UserInfo -or $TimestampUrl.Query -or $TimestampUrl.Fragment) {
            throw 'Use the public RFC 3161 timestamp endpoint supplied by the certificate authority.'
        }
        $certificate = Get-Item -LiteralPath "Cert:\CurrentUser\My\$CertificateThumbprint"
        if (-not $certificate.HasPrivateKey -or $certificate.NotBefore -gt (Get-Date) -or
            $certificate.NotAfter -lt (Get-Date) -or
            $certificate.EnhancedKeyUsageList.ObjectId -notcontains '1.3.6.1.5.5.7.3.3') {
            throw 'The selected certificate needs a current code-signing key.'
        }
        $configOverride = @{
            bundle = @{
                windows = @{
                    certificateThumbprint = $CertificateThumbprint
                    digestAlgorithm = 'sha256'
                    timestampUrl = $TimestampUrl.AbsoluteUri
                    tsp = $true
                }
            }
        } | ConvertTo-Json -Depth 4 -Compress
        $flags += @('--config', $configOverride)
    }
    # Do not embed a developer's Windows profile path in Rust panic locations.
    $rustFlags = @()
    if ($previousFlags) { $rustFlags += $previousFlags -split [char]31 }
    elseif ($env:RUSTFLAGS) { $rustFlags += $env:RUSTFLAGS.Trim() -split '\s+' }
    $workspaceRoot = (Resolve-Path -LiteralPath '../..').Path
    $rustFlags += "--remap-path-prefix=$env:USERPROFILE=/build/user"
    if ($env:CARGO_HOME) { $rustFlags += "--remap-path-prefix=$env:CARGO_HOME=/build/cargo" }
    $rustFlags += "--remap-path-prefix=$workspaceRoot=/build/notive"
    $env:CARGO_ENCODED_RUSTFLAGS = $rustFlags -join [char]31
    $resources = @{}
    if ($ReviewNotices) {
        if ($target -notin 'x86_64-pc-windows-gnu', 'aarch64-pc-windows-gnullvm') {
            throw 'The supplied review notices cover the Windows GNU and GNU-LLVM builds only.'
        }
        $resources = & (Join-Path $PSScriptRoot 'desktop-notices.ps1') -Directory $ReviewNotices
    }
    if ($target -eq 'aarch64-pc-windows-gnullvm') {
        # Tauri 2.13 copies the ARM64 loader to target but only auto-bundles
        # it for *-windows-gnu. Map this built resource at packaging time.
        $resources["target/$target/release/WebView2Loader.dll"] = 'WebView2Loader.dll'
    }
    if ($resources.Count) {
        & node $cli build @flags '--no-bundle' '--' '--locked'
        $resource = @{ bundle = @{ resources = $resources } } | ConvertTo-Json -Depth 4 -Compress
        & node $cli bundle @flags '--bundles' 'nsis' '--config' $resource
        $template = Get-Content -LiteralPath (Join-Path $release "nsis/$Architecture/installer.nsi") -Raw
        foreach ($destination in $resources.Values) {
            if (-not $template.Contains('"/oname=' + $destination.Replace('/', '\') + '"')) {
                throw "The NSIS installer omitted $destination."
            }
        }
    } else {
        & node $cli build @flags '--bundles' 'nsis' '--' '--locked'
    }
    & node (Join-Path $PSScriptRoot 'desktop-verify.ts') $Architecture $release
    $app = Join-Path $release "$($config.mainBinaryName).exe"
    $file = "$($config.productName)_$($config.version)_$Architecture-setup.exe"
    $folder = Join-Path $release 'bundle/nsis'
    $installer = Join-Path $folder $file
    foreach ($path in $app, $installer) {
        $metadata = (Get-Item -LiteralPath $path).VersionInfo
        if ($metadata.ProductVersion -ne $config.version -or $metadata.ProductName -ne $config.productName) {
            throw 'Unexpected Windows product metadata.'
        }
        $signature = Get-AuthenticodeSignature -LiteralPath $path
        if ($sign) {
            if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $CertificateThumbprint -or
                -not $signature.TimeStamperCertificate) {
                throw 'Authenticode signature, signing identity or timestamp verification failed.'
            }
        } elseif ($signature.Status -ne 'NotSigned') {
            throw 'Unexpected signature in the unsigned review build. Use a clean target directory.'
        }
    }
    $hash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath (Join-Path $folder 'SHA256SUMS') -Value "$hash  $file" -Encoding ascii
    if ($sign) { Write-Output 'Verified signature and timestamp on both the app and the installer.' }
    else { Write-Output 'Unsigned review build for private testing.' }
    Write-Output "$hash  $file"
} finally {
    $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags
    Pop-Location
}
