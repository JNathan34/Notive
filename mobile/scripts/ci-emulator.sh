#!/usr/bin/env bash
# Only the fresh GitHub-hosted worker may install SDK images or change test radios.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
[[ "$(uname -sm)" == "Linux x86_64" && -n "${RUNNER_TEMP:-}" && -n "${ANDROID_HOME:-}" ]]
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

# The headless QEMU executable still links audio and graphics libraries on Ubuntu.
dependencies=(libpulse0 libnss3 libx11-6 libx11-xcb1 libxcomposite1 libxdamage1 libxcursor1
  libxi6 libxrandr2 libxtst6 libxkbcommon0 libxkbcommon-x11-0 libxcb-cursor0
  libasound2t64 libgl1 libegl1 libvulkan1)
missing=()
for package in "${dependencies[@]}"; do
  if ! dpkg-query -W -f='${Status}' "$package" 2>/dev/null | grep -q 'install ok installed'; then
    missing+=("$package")
  fi
done
if (( ${#missing[@]} )); then
  echo "Preparing missing headless dependencies: ${missing[*]}"
  sudo apt-get -o Acquire::Retries=2 update -qq
  sudo apt-get -o Acquire::Retries=2 install --no-install-recommends -y -qq "${missing[@]}"
fi
sdk() { "$NOTIVE_ANDROID_TOOLS/sdkmanager" --sdk_root="$ANDROID_HOME" "$@"; }
avd() { "$NOTIVE_ANDROID_TOOLS/avdmanager" "$@"; }
sdk emulator
emulator="$ANDROID_HOME/emulator/emulator"
"$emulator" -version | sed -n '1p'
"$emulator" -accel-check
for binary in "$emulator" "$ANDROID_HOME"/emulator/qemu/linux-x86_64/qemu-system-x86_64*; do
  [[ -x "$binary" ]] || continue
  ldd "$binary" 2>/dev/null | awk '/not found/ {print "Check shared library: " $1}' || true
done
echo "Logical CPUs: $(nproc)"
awk '/MemAvailable:/ {printf "Available RAM: %d MiB\n", $2 / 1024}' /proc/meminfo
df -Ph "$RUNNER_TEMP" | tail -1 | awk '{print "Free disk: " $4}'
free_kib() { df -Pk "$1" | awk 'END{print $4}'; }
scratch="$RUNNER_TEMP"
# Some hosted workers have an additional temporary data disk. Leave the
# runner's preinstalled SDKs, system packages and unrelated files intact.
if mountpoint -q /mnt && [[ "$(free_kib /mnt)" -gt "$(free_kib "$RUNNER_TEMP")" ]]; then
  scratch=$(sudo mktemp -d /mnt/notive-device.XXXXXXXX)
  sudo chown "$(id -u):$(id -g)" "$scratch"
fi
export ANDROID_AVD_HOME="$scratch/notive-avd"
export XDG_RUNTIME_DIR="$RUNNER_TEMP/notive-runtime"
mkdir -m 700 -p "$ANDROID_AVD_HOME" "$XDG_RUNTIME_DIR"
adb start-server
pid=''
serial=''
device() { timeout 10s adb -s "$serial" "$@"; }
stop_guest() {
  if [[ -n "$pid" ]]; then
    device emu kill >/dev/null 2>&1 || true
    for _ in {1..10}; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    pid=''
  fi
}
trap stop_guest EXIT

diagnose() {
  # Only pre-install emulator output. Do not dump application logs or ADB state.
  echo "Android $api failed to boot. Last sanitized emulator diagnostics:"
  tail -n 60 "$log" |
    sed -E '/[Tt]oken|[Ss]ecret|[Pp]assword|[Cc]redential|[Jj][Ww][Tt]|[Kk]ey|[Cc]ertificate|[Aa]uthentic|[Ee]nvironment|[Hh]eader/d;
      s@https?://[^ ]+@<url>@g; s@/home/[^ /]+@<home>@g; s@/tmp/[^ ]+@<temporary>@g;
      s@[A-Za-z0-9_=-]{36,}@<redacted>@g' | cut -c1-240
  df -Ph "$ANDROID_AVD_HOME" | tail -1 | awk '{print "Free AVD disk: " $4}'
  awk '/MemAvailable:/ {printf "Available RAM: %d MiB\n", $2 / 1024}' /proc/meminfo
}
boot() {
  api=$1
  local port=$2 gpu=$3 width=$4 height=$5 density=$6
  local image="system-images;android-$api;default;x86_64"
  local name="NotiveReview${api//./_}"
  local directory="$ANDROID_AVD_HOME/$name.avd"
  local system="$ANDROID_HOME/system-images/android-$api/default/x86_64/system.img"
  serial="emulator-$port"
  log="$RUNNER_TEMP/notive-$api-boot.log"
  echo "Preparing Android $api, x86_64, $gpu, ${width}x${height}."
  local free
  free=$(df -Pk "$RUNNER_TEMP" | awk 'END{print $4}')
  if [[ "$free" -lt 4194304 && ! -f "$system" ]]; then
    echo "Insufficient free space to unpack another image."
    return 1
  fi
  if [[ ! -f "$system" ]]; then installed_for_attempt="$image"; fi
  sdk "$image" || return 1
  test -f "$system" || return 1
  df -Ph "$ANDROID_AVD_HOME" | tail -1 | awk '{print "Free AVD disk after SDK install: " $4}'
  echo no | avd create avd --name "$name" --path "$directory" --package "$image" --device pixel_6 || return 1
  test -f "$directory/config.ini" || return 1
  # Keep the fresh guest small enough for a standard private-repository Linux runner.
  sed -i -E '/^(hw\.(ramSize|cpu\.ncore|lcd\.(width|height|density)|camera\.(front|back))|disk\.dataPartition\.size)[[:space:]]*=/d' "$directory/config.ini" || return 1
  cat >>"$directory/config.ini" <<CONFIG

hw.ramSize=2048
hw.cpu.ncore=2
hw.lcd.width=$width
hw.lcd.height=$height
hw.lcd.density=$density
hw.camera.front=none
hw.camera.back=none
hw.sdCard=no
disk.dataPartition.size=2048M
CONFIG
  grep -Fx 'disk.dataPartition.size=2048M' "$directory/config.ini" || return 1
  # Compare the launcher's own inventory before waiting for a missing device.
  if ! "$emulator" -list-avds | grep -Fx "$name" >/dev/null; then
    echo "The Android launcher could not locate the new AVD."
    return 1
  fi
  "$emulator" -avd "$name" -port "$port" -accel on -gpu "$gpu" -cores 2 -memory 2048 -partition-size 2048 \
    -no-window -no-snapshot -no-boot-anim -no-audio -no-metrics -feature -Vulkan \
    >"$log" 2>&1 &
  pid=$!
  for tick in {1..120}; do
    if ! kill -0 "$pid" 2>/dev/null; then
      local code=0
      wait "$pid" || code=$?
      pid=''
      echo "Emulator launcher exited with status $code."
      diagnose
      return 1
    fi
    if [[ "$(device shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; then
      local webview
      webview=$(device shell dumpsys webviewupdate | sed -nE 's/.*Current WebView package.*,[[:space:]]*([0-9]+)\..*/\1/p' | head -1)
      if [[ ! "$webview" =~ ^[0-9]+$ || "$webview" -lt 120 ]]; then
        echo "The image is missing a compatible WebView (120 or newer required)."
        return 1
      fi
      echo "Android $api booted with WebView $webview."
      return 0
    fi
    if (( tick % 15 == 0 )); then echo "Waiting for Android $api ($tick/120)."; fi
    sleep 2
  done
  diagnose
  return 1
}
attempt() {
  local installed_for_attempt=''
  if boot "$@"; then return 0; fi
  stop_guest
  # Release only the disposable AVD made in our own private job directory.
  avd delete avd --name "NotiveReview${api//./_}" >/dev/null 2>&1 || true
  if [[ "$installed_for_attempt" == "system-images;android-$api;default;x86_64" ]]; then
    sdk --uninstall "$installed_for_attempt" || true
  fi
  return 1
}

# Retry launch failures only. A failing application test must fail the job.
attempt 36 5574 software 1080 1920 420 ||
  attempt 35 5576 swiftshader 720 1280 320 ||
  attempt 37.0 5578 swangle 720 1280 320 ||
  { echo 'No supported Android guest reached a usable WebView.' >&2; exit 1; }
device shell input keyevent KEYCODE_WAKEUP
device shell wm dismiss-keyguard
device shell cmd connectivity airplane-mode enable
device shell svc wifi disable
device shell svc data disable
# Airplane mode leaves Ethernet alone. Never do this on a physical target or
# on a pre-existing AVD. The only matching guest is the one booted above.
default_route() {
  device shell dumpsys connectivity | tr -d '\r' |
    awk '/Active default network:/ {seen=1; state=($NF=="none" ? "absent" : "present")}
      END {print seen ? state : "unknown"}'
}
for _ in {1..10}; do
  [[ "$(default_route)" == absent ]] && break
  sleep 1
done
if [[ "$(default_route)" == present ]]; then
  # AOSP development images may expose a separate virtual Ethernet interface.
  # This targets only eth0 inside the disposable guest, never a runner interface.
  device emu avd name | tr -d '\r' | grep -Fx "NotiveReview${api//./_}" >/dev/null
  if device shell test -d /sys/class/net/eth0 && [[ "$(device shell getprop ro.debuggable | tr -d '\r')" == 1 ]]; then
    echo 'Disconnecting the test emulator virtual Ethernet link.'
    device shell su 0 ip link set dev eth0 down
  fi
fi
for _ in {1..15}; do
  [[ "$(default_route)" == absent ]] && break
  sleep 1
done
route=$(default_route)
echo "Android default route: $route. The device test checks all app-visible transports independently."
[[ "$route" != present ]] || { echo 'The disposable guest still has a default route.' >&2; exit 1; }
device shell settings put global window_animation_scale 0
device shell settings put global transition_animation_scale 0
device shell settings put global animator_duration_scale 0
device shell getprop ro.build.version.sdk
bash scripts/android-check.sh "$serial" emulator
saved=$(device shell run-as io.github.jnathan34.folio.review ls -A no_backup)
[[ "$saved" != *session-* ]] || { echo "Screenshots require an empty session store." >&2; exit 1; }
device shell am start -W -n io.github.jnathan34.folio.review/io.github.jnathan34.folio.MainActivity >/dev/null
sleep 6
device exec-out screencap -p > "$RUNNER_TEMP/android-offline.png"
test -s "$RUNNER_TEMP/android-offline.png"
if [[ "${NOTIVE_CAPTURE_PLAY:-false}" == true ]]; then
  bash scripts/ci-capture-play.sh "$serial"
fi
