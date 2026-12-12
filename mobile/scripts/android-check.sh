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
  local result name="$1"
  shift
  result="$(device shell am instrument -w -e class "$checks#$name" "$@" "$test_runner" | tr -d '\r')"
  if ! grep -qx 'OK (1 test)' <<<"$result"; then
    echo "Device check $name failed." >&2
    # Limit output to test locations, static predicates, flags and lengths.
    grep -E '(DeviceChecks|ReviewDocuments)\.java:[0-9]+|AssertionError: Timed out waiting for' <<<"$result" >&2 || true
    grep -Eo 'Offline check default=(true|false) ethernet=(true|false) internet=(true|false) webOnline=(true|false)' <<<"$result" >&2 || true
    grep -Eo 'UI state( [A-Za-z]+=[0-9]+)+' <<<"$result" >&2 || true
    exit 1
  fi
  echo "$name passed"
}
check_case navigationAndKeyStore
check_case createOffline
echo 'Verified no default route, Ethernet or Internet-capable network. WebView observed offline state.'
device shell am force-stop "$app"
check_case reopenOffline
check_case cancelledSaveAndBrowserHandoff
if [[ "$2" == emulator && "$(device shell getprop ro.build.version.sdk | tr -d '\r')" -ge 29 ]]; then
  if [[ -n "${NOTIVE_PRIOR_RUN:-}" ]] && ! unzip -p android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk 'classes*.dex' |
      LC_ALL=C grep -aF 'Lio/github/jnathan34/folio/ReviewDocuments;' >/dev/null; then
    echo 'Previous test APK does not include the emulator document round trip. Build a fresh package to run it.'
  else
    check_case documentRoundTrip -e notiveDocuments offline
  fi
fi
echo 'The disposable review installation was retained.'
