#requires -Version 7.4
# Run on the release owner's Windows account. The private part never leaves CNG.
using namespace System.Security.Cryptography
[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [ValidateSet('Initialize', 'Check', 'Sign')][string] $Action,
  [ValidateSet('windows-x64','windows-arm64','android-review','android-play')][string] $Target,
  [ValidateSet('private','direct','play')][string] $Delivery = 'private',
  [string] $Package,
  [string] $ExpectedSha256,
  [string] $Notes,
  [string] $OutputDirectory
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Use the release owner''s Windows account.' }
$root = Split-Path $PSScriptRoot -Parent
$pin = Join-Path $root 'packages/security/update-public.txt'
if ((Get-Item -LiteralPath $pin).LinkType) { throw 'Linked public key file.' }
$trusted = [IO.File]::ReadAllText($pin).Trim()
$name = 'Notive.Update.Release.v1'
$provider = [CngProvider]::MicrosoftSoftwareKeyStorageProvider
$found = [CngKey]::Exists($name, $provider)
if ($Action -eq 'Initialize') {
  if ($trusted -cne 'pending') { throw 'This source already trusts a publisher. Use Check.' }
  if (!$found) {
    $settings = [CngKeyCreationParameters]::new()
    $settings.Provider = $provider
    $settings.ExportPolicy = [CngExportPolicies]::None
    $settings.KeyUsage = [CngKeyUsages]::Signing
    $settings.Parameters.Add([CngProperty]::new('Length', [BitConverter]::GetBytes([int]3072), [CngPropertyOptions]::None))
    $created = [CngKey]::Create([CngAlgorithm]::Rsa, $name, $settings)
    $created.Dispose()
    $found = $true
  }
}
if (!$found) { throw 'This Windows account does not have the update signing key.' }
$key = [CngKey]::Open($name, $provider)
try {
  if ($key.IsMachineKey -or $key.IsEphemeral -or $key.KeySize -ne 3072 -or
      $key.ExportPolicy -ne [CngExportPolicies]::None -or $key.KeyUsage -ne [CngKeyUsages]::Signing -or
      $key.AlgorithmGroup -ne [CngAlgorithmGroup]::Rsa) {
    throw 'Unexpected CNG key properties.'
  }
  $rsa = [RSACng]::new($key)
  try {
    $public = $rsa.ExportParameters($false)
    if ([Convert]::ToHexString($public.Exponent) -cne '010001') { throw 'Unexpected public exponent.' }
    $hex = [Convert]::ToHexString($public.Modulus).ToLowerInvariant()
    if ($Action -eq 'Initialize') {
      if ([IO.File]::ReadAllText($pin).Trim() -cne 'pending') { throw 'Trust file changed.' }
      [IO.File]::WriteAllText($pin, $hex + [char]10, [Text.UTF8Encoding]::new($false))
      $trusted = [IO.File]::ReadAllText($pin).Trim()
    }
    if ($trusted -cne $hex) { throw 'This Windows account is not the pinned update publisher.' }
    if ($Action -ne 'Sign') {
      Write-Output 'Verified pinned update publisher. Current user, persistent, signing only, non-exportable RSA 3072.'
      return
    }
    if (!$Target -or !$OutputDirectory -or [string]::IsNullOrWhiteSpace($Notes) -or $Notes.Length -gt 360 -or
        $Notes -match '[\p{Cc}\p{Cf}\u2028\u2029]') { throw 'Supply a target, output directory and one short public release note.' }
    $target = $Target.ToLowerInvariant()
    $delivery = $Delivery.ToLowerInvariant()
    $version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
    $build = [IO.File]::ReadAllText((Join-Path $root 'packages/core/build-number.txt')).Trim()
    if ($version -cnotmatch '^(0|[1-9][0-9]{0,5})(\.(0|[1-9][0-9]{0,5})){2}$' -or
        $build -cnotmatch '^[1-9][0-9]{0,9}$' -or [long]$build -gt 2100000000) { throw 'Invalid source version.' }
    if ($target -eq 'android-play') {
      if ($delivery -ne 'play' -or $Package -or $ExpectedSha256) { throw 'Play releases use only the official listing.' }
      $size = 0
      $digest = '0' * 64
    } else {
      if ($delivery -eq 'play' -or !$Package -or $ExpectedSha256 -notmatch '^[0-9a-f]{64}$') {
        throw 'Supply the built package and the independently checked SHA-256.'
      }
      $expected = if ($target -eq 'android-review') { "Notive-$version-review.apk" }
                  else { 'Notive_' + $version + '_' + $target.Substring(8) + '-setup.exe' }
      $file = Get-Item -LiteralPath $Package
      if ($file.PSIsContainer -or $file.LinkType -or $file.Name -cne $expected -or
          $file.Length -lt 1 -or $file.Length -gt 25MB) { throw 'Unexpected package, filename or size.' }
      $size = $file.Length
      $digest = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($ExpectedSha256 -ne $digest) { throw 'The package does not match the reviewed build.' }
    }
    $folder = Get-Item -LiteralPath $OutputDirectory
    if (!$folder.PSIsContainer -or $folder.LinkType) { throw 'Use a local staging directory.' }
    $destination = Join-Path $folder.FullName ($target + '.json')
    $record = [ordered]@{target=$target;version=$version;build=[int]$build;delivery=$delivery;size=$size;sha256=$digest;notes=$Notes}
    $message = [Text.UTF8Encoding]::new($false,$true).GetBytes((@('Notive update 1') + @($record.Values)) -join [char]10)
    $signature = $rsa.SignData($message, [HashAlgorithmName]::SHA256, [RSASignaturePadding]::Pkcs1)
    if (!$rsa.VerifyData($message, $signature, [HashAlgorithmName]::SHA256, [RSASignaturePadding]::Pkcs1)) {
      throw 'Update signature verification failed.'
    }
    $entry = [ordered]@{release=$record;signature=[Convert]::ToHexString($signature).ToLowerInvariant()}
    $content = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $entry -Depth 4 -Compress) + [char]10)
    $out = [IO.File]::Open($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $out.Write($content); $out.Flush($true) } finally { $out.Dispose() }
    Write-Output "Signed $target $version build $build for $delivery delivery. Nothing was uploaded."
  } finally { $rsa.Dispose() }
} finally { $key.Dispose() }
