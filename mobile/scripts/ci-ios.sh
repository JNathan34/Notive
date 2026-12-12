#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
xcodebuild -version
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$RUNNER_TEMP/DerivedData" \
  CODE_SIGNING_ALLOWED=NO build
app="$RUNNER_TEMP/DerivedData/Build/Products/Debug-iphonesimulator/App.app"
test -f "$app/public/native-shell.js"
device="$(xcrun simctl list devicetypes --json | node -e '
  const {devicetypes} = JSON.parse(require("node:fs").readFileSync(0))
  console.log(devicetypes.filter((d) => /^iPhone (16|17)( Pro)?$/.test(d.name)).at(-1).identifier)
')"
runtime="$(xcrun simctl list runtimes --json | node -e '
  const {runtimes} = JSON.parse(require("node:fs").readFileSync(0))
  console.log(runtimes.filter((r) => r.isAvailable && r.name.startsWith("iOS ")).at(-1).identifier)
')"
id="$(xcrun simctl create NotiveReview "$device" "$runtime")"
trap 'xcrun simctl shutdown "$id" || true' EXIT
xcrun simctl boot "$id"
xcrun simctl bootstatus "$id" -b
xcrun simctl install "$id" "$app"
xcrun simctl launch "$id" io.github.jnathan34.folio
sleep 8
xcrun simctl io "$id" screenshot "$RUNNER_TEMP/ios-first-launch.png"
xcrun simctl terminate "$id" io.github.jnathan34.folio
xcrun simctl launch "$id" io.github.jnathan34.folio
sleep 5
xcrun simctl io "$id" screenshot "$RUNNER_TEMP/ios-reopen.png"
ditto -c -k --keepParent "$app" "$RUNNER_TEMP/Notive-simulator.zip"
(cd "$RUNNER_TEMP" && shasum -a 256 Notive-simulator.zip > Notive-simulator.sha256)
