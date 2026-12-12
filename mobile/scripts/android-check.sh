#!/usr/bin/env bash
# Runs against exactly one disposable review target. No app replacement or device wipe.
set -euo pipefail
cd "$(dirname "$0")/.."
serial="${1:?Supply the disposable ADB serial}"
case "${2:-}" in
  emulator) [[ "$serial" == emulator-* ]] || exit 2 ;;
  physical) [[ "$serial" != emulator-* && "${NOTIVE_DISPOSABLE_DEVICE:-}" == yes ]] || exit 2 ;;
  *) echo "Specify emulator or physical as the second argument." >&2; exit 2 ;;
esac
device() { adb -s "$serial" "$@"; }
app=io.github.jnathan34.folio.review
testpkg="$app.test"
checks=io.github.jnathan34.folio.DeviceChecks
test_runner="$testpkg/androidx.test.runner.AndroidJUnitRunner"
[[ "$(device get-state | tr -d '\r')" == device ]]
[[ "$(device shell settings get global airplane_mode_on | tr -d '\r')" == 1 ]] || {
  echo "Put the disposable test device in airplane mode and disable Wi-Fi first." >&2
  exit 1
}
for package in "$app" "$testpkg"; do
  if device shell pm path "$package" | grep -F 'package:' >/dev/null; then
    echo "A review app is already installed. Use a fresh test profile." >&2
    exit 1
  fi
done
device install -t android/app/build/outputs/apk/debug/app-debug.apk
device install -t android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

check_case() {
  local result
  result="$(device shell am instrument -w -e class "$checks#$1" "$test_runner" | tr -d '\r')"
  if ! grep -qx 'OK (1 test)' <<<"$result"; then
    echo "Device check $1 failed." >&2
    # Report test code locations only. Never emit device or application state.
    grep -E 'DeviceChecks\.java:[0-9]+|AssertionError: Timed out waiting for' <<<"$result" >&2 || true
    grep -Eo 'Offline check default=(true|false) ethernet=(true|false) internet=(true|false) webOnline=(true|false)' <<<"$result" >&2 || true
    grep -Eo 'UI state( [A-Za-z]+=[0-9]+)+' <<<"$result" >&2 || true
    exit 1
  fi
  echo "$1 passed"
}
check_case navigationAndKeyStore
check_case createOffline
echo 'Verified no default route, Ethernet or Internet-capable network. WebView observed offline state.'
device shell am force-stop "$app"
check_case reopenOffline
check_case cancelledSaveAndBrowserHandoff
echo 'The disposable review installation was retained.'
