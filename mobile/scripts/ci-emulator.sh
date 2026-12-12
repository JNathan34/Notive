#!/usr/bin/env bash
# Only the temporary GitHub-hosted Linux worker may change the newly created AVD's radios.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
test -c /dev/kvm || { echo "KVM is unavailable on this runner." >&2; exit 1; }
if [[ ! -w /dev/kvm ]]; then
  if command -v setfacl >/dev/null; then
    sudo setfacl -m "u:$(id -un):rw" /dev/kvm
  else
    sudo chgrp "$(id -gn)" /dev/kvm
    sudo chmod g+rw /dev/kvm
  fi
fi
test -w /dev/kvm
export ANDROID_AVD_HOME="$RUNNER_TEMP/notive-avd"
mkdir -p "$ANDROID_AVD_HOME"
image='system-images;android-37.0;default;x86_64'
"$NOTIVE_ANDROID_TOOLS/sdkmanager" --sdk_root="$ANDROID_HOME" "$image" emulator
test -f "$ANDROID_HOME/system-images/android-37.0/default/x86_64/system.img"
"$ANDROID_HOME/emulator/emulator" -accel-check
echo no | "$NOTIVE_ANDROID_TOOLS/avdmanager" create avd --name NotiveReview --package "$image" --device pixel_6
serial=emulator-5574
device() { adb -s "$serial" "$@"; }
adb start-server
"$ANDROID_HOME/emulator/emulator" -avd NotiveReview -port 5574 -accel on -gpu swiftshader \
  -no-window -no-snapshot -no-boot-anim -no-audio -no-metrics >"$RUNNER_TEMP/avd.log" 2>&1 &
avd_pid=$!
trap 'device emu kill >/dev/null 2>&1 || true' EXIT
for _ in {1..180}; do
  if ! kill -0 "$avd_pid" 2>/dev/null; then
    echo "The Android emulator exited before startup." >&2
    grep -E 'ERROR|FATAL|PANIC' "$RUNNER_TEMP/avd.log" | head -n 10 || true
    exit 1
  fi
  if [[ "$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; then break; fi
  sleep 2
done
[[ "$(device shell getprop sys.boot_completed | tr -d '\r')" == 1 ]]
device shell input keyevent KEYCODE_WAKEUP
device shell wm dismiss-keyguard
device shell cmd connectivity airplane-mode enable
device shell svc wifi disable
device shell svc data disable
device shell settings put global window_animation_scale 0
device shell settings put global transition_animation_scale 0
device shell settings put global animator_duration_scale 0
device shell getprop ro.build.version.sdk
device shell dumpsys webviewupdate | grep 'Current WebView package' || true
bash scripts/android-check.sh "$serial" emulator
device shell am start -W -n io.github.jnathan34.folio.review/io.github.jnathan34.folio.MainActivity >/dev/null
sleep 6
device exec-out screencap -p > "$RUNNER_TEMP/android-offline.png"
test -s "$RUNNER_TEMP/android-offline.png"
