#!/usr/bin/env bash
# Called only after android-check.sh has completed on this job's fresh AVD.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
serial="${1:?Enter the isolated emulator serial}"
[[ "$serial" =~ ^emulator-557[468]$ && "${NOTIVE_CAPTURE_PLAY:-}" == true ]]
device() { adb -s "$serial" "$@"; }
[[ "$(device shell settings get global airplane_mode_on | tr -d '\r')" == 1 ]]
app=io.github.jnathan34.folio.review
runner="$app.test/androidx.test.runner.AndroidJUnitRunner"
testcase=io.github.jnathan34.folio.DeviceChecks#captureStoreImages
result="$(device shell am instrument -w -e notiveCapture offline -e class "$testcase" "$runner" | tr -d '\r')"
if ! grep -qx 'OK (1 test)' <<<"$result"; then
  echo 'Private Play capture failed.' >&2
  grep -E 'DeviceChecks\.java:[0-9]+|AssertionError: Timed out waiting for|failed-(button|input|save|unsafe-screen|capture|note-name|source|write|text|read|unexpected-profile|network|results|tasks)' <<<"$result" >&2 || true
  grep -Eo 'UI state( [A-Za-z]+=[0-9]+)+' <<<"$result" >&2 || true
  exit 1
fi
mkdir "$RUNNER_TEMP/play"
for frame in 01-journal 02-graph 03-search 04-tasks; do
  file="$RUNNER_TEMP/play/$frame.jpg"
  device exec-out run-as "$app" cat "files/store-previews/$frame.jpg" > "$file"
  test -s "$file"
  file --brief "$file" | grep -F 'JPEG image data' >/dev/null
done
(cd "$RUNNER_TEMP/play" && sha256sum *.jpg > SHA256SUMS)
