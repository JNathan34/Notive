#!/usr/bin/env bash
# The hosted Ubuntu image installs the SDK but does not export the CLI on PATH.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
[[ -n "${ANDROID_HOME:-}" && -d "$ANDROID_HOME" && -d "$ANDROID_HOME/licenses" ]]
tools="$ANDROID_HOME/cmdline-tools/latest"
if ! [[ -x "$tools/bin/sdkmanager" && -x "$tools/bin/avdmanager" ]] ||
   ! grep -Eq '^Pkg.Revision[ ]*=[ ]*24\.0([.]0)?[[:space:]]*$' "$tools/source.properties"; then
  # Linux command-line tools 24.0 from Google's stable SDK package index.
  archive="$RUNNER_TEMP/notive-android-tools.zip"
  unpack="$RUNNER_TEMP/notive-android-tools"
  tools="$ANDROID_HOME/cmdline-tools/notive-24.0"
  curl --fail --silent --show-error --location --retry 3 --proto '=https' \
    'https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip' -o "$archive"
  echo "c71a5ad028f8cd0ed744b0876beb0007f93d082a7ba3e215685bb2b6420da9d3  $archive" | sha256sum -c -
  test ! -e "$tools"
  mkdir -p "$unpack" "$ANDROID_HOME/cmdline-tools"
  unzip -q "$archive" -d "$unpack"
  mv "$unpack/cmdline-tools" "$tools"
fi
test -x "$tools/bin/sdkmanager"
test -x "$tools/bin/avdmanager"
echo "NOTIVE_ANDROID_TOOLS=$tools/bin" >> "$GITHUB_ENV"
printf '%s\n' "$tools/bin" "$ANDROID_HOME/platform-tools" "$ANDROID_HOME/emulator" >> "$GITHUB_PATH"
"$tools/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --version
if [[ "${1:-}" != device ]]; then
  "$tools/bin/sdkmanager" --sdk_root="$ANDROID_HOME" 'platforms;android-37.0'
  test -f "$ANDROID_HOME/platforms/android-37.0/android.jar"
fi
"$tools/bin/sdkmanager" --sdk_root="$ANDROID_HOME" 'build-tools;36.0.0' 'platform-tools'
test -x "$ANDROID_HOME/build-tools/36.0.0/apksigner"
"$ANDROID_HOME/platform-tools/adb" version
