#Requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Directory
)

# Match the exact GNU/LLVM review pack to its locked dependency inventory.
# Only these three reviewed files belong in the installed Notices directory.
$ErrorActionPreference = 'Stop'
$native = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../apps/desktop/src-tauri')).Path
$version = (Get-Content -Raw -LiteralPath (Join-Path $native 'tauri.conf.json') | ConvertFrom-Json).version
$lockHash = (Get-FileHash -LiteralPath (Join-Path $native 'Cargo.lock') -Algorithm SHA256).Hash
if ($version -ne '0.1.0' -or $lockHash -ne '500c2ce1314a992958cb1ced1b44056f6f6e8e26d4cc33f90e64bfe4bda6f951') {
    throw 'The Windows notices need a fresh review for this version or Cargo.lock.'
}
$expected = @{
    'THIRD-PARTY-NOTICES.txt'           = 'ed9502f1474591fe74ce997ae577a4ea1d39a33f6287f44732a46a5b7fe7b8b5'
    'RUST-DEPENDENCIES.csv'             = '640f9b171fdb59c4a8618f3fc31b52e6372f1748667ae37d5aa5ed2f36ba41ca'
    'Rust-standard-library-notices.html' = '626556344c12679d7cab2c1aa2ce80de01937b62c2c88c62f0650a469be18799'
}
$resources = @{}
$relative = "target/review-notices-$version"
$stage = Join-Path $native $relative
foreach ($name in $expected.Keys) {
    $inputFile = Join-Path $Directory $name
    if ((Get-FileHash -LiteralPath $inputFile -Algorithm SHA256).Hash -ne $expected[$name]) {
        throw "Unexpected Windows notice contents in $name."
    }
}
[IO.Directory]::CreateDirectory($stage) | Out-Null
if ((Get-Item -LiteralPath $stage).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'The notice staging directory cannot be a link.'
}
foreach ($name in $expected.Keys) {
    $staged = Join-Path $stage $name
    if (-not (Test-Path -LiteralPath $staged)) {
        [IO.File]::Copy((Resolve-Path -LiteralPath (Join-Path $Directory $name)).Path, $staged, $false)
    }
    if (((Get-Item -LiteralPath $staged).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ne $expected[$name]) {
        throw "Unexpected staged notice file $name. Use a clean build directory."
    }
    $resources["$relative/$name"] = "Notices/$name"
}
$resources
