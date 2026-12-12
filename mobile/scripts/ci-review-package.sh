#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd "$(dirname "$0")/.."
dest="$PWD/android/app/build/outputs/apk"
cd "$RUNNER_TEMP/mobile"
files=(Notive-androidTest.apk Notive-review.apk Notive-unsigned.aab)
for file in "${files[@]}" SHA256SUMS; do
  [[ -f "$file" && ! -L "$file" ]]
done
# Only the three named files are hashed. Never follow paths supplied by a manifest.
sha256sum "${files[@]}" | cmp --silent - SHA256SUMS || {
  echo 'Android package checksum verification failed.' >&2
  exit 1
}
tools="$ANDROID_HOME/build-tools/36.0.0"
certificate() {
  "$tools/apksigner" verify --print-certs "$1" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p'
}
signer=$(certificate Notive-review.apk)
[[ "$signer" =~ ^[0-9a-fA-F]{64}$ && "$(certificate Notive-androidTest.apk)" == "$signer" ]]
for file in Notive-review.apk Notive-androidTest.apk; do
  package=io.github.jnathan34.folio.review
  if [[ "$file" == Notive-androidTest.apk ]]; then package+=.test; fi
  "$tools/aapt" dump badging "$file" | grep -F "package: name='$package' " >/dev/null
done
mkdir -p "$dest/debug" "$dest/androidTest/debug"
cp Notive-review.apk "$dest/debug/app-debug.apk"
cp Notive-androidTest.apk "$dest/androidTest/debug/app-debug-androidTest.apk"
echo 'Verified review and test package IDs, signing certificates and all SHA-256 checksums.'
