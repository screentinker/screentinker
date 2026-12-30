#!/usr/bin/env bash
# Archive one of the iPhone/iPad apps for a device, in Release.
#
#   scripts/ios-testflight.sh player|manager
#
# With App Store Connect credentials in the environment (APPLE_TEAM_ID, ASC_KEY_ID, ASC_ISSUER_ID,
# ASC_KEY_P8 = the text of the .p8 key), Xcode signs in the cloud with that API key (no certificate
# or profile files anywhere) and uploads the build to TestFlight. Without them it makes an unsigned
# device archive only, which checks that the Release build for a real device compiles.
#
# Runs on macOS (the TestFlight workflow); there is no Linux path. Setup: docs/ios-testflight.md.
set -euo pipefail

app=${1:?usage: ios-testflight.sh player|manager}
case "$app" in
  player)  dir=ios;         project=ScreenTinker.xcodeproj;        scheme=ScreenTinker ;;
  manager) dir=ios-manager; project=ScreenTinkerManager.xcodeproj; scheme=ScreenTinkerManager ;;
  *) echo "unknown app: $app (player or manager)" >&2; exit 2 ;;
esac

root=$(cd "$(dirname "$0")/.." && pwd)
out="${RUNNER_TEMP:-$(mktemp -d)}/testflight-$app"
mkdir -p "$out"
build=${BUILD_NUMBER:-1}

# With credentials this build is uploaded: only for a commit whose own CI run passed the security gate, here and in
# CI alike. Asked before the project is generated, while the checkout still is the commit.
if [ -n "${ASC_KEY_P8:-}" ]; then node "$root/scripts/release-gate.js" --commit; fi

cd "$root/$dir"
command -v xcodegen >/dev/null || brew install xcodegen
xcodegen generate
xcodebuild -version

# Keep xcodebuild's long log in a file: show the tail, and the real exit status.
run() {
  local log=$1; shift
  if "$@" >"$log" 2>&1; then
    tail -n 25 "$log"
  else
    tail -n 200 "$log"
    echo "xcodebuild failed; the full log is $log" >&2
    return 1
  fi
}

archive="$out/$scheme.xcarchive"

if [ -z "${APPLE_TEAM_ID:-}" ] || [ -z "${ASC_KEY_ID:-}" ] || [ -z "${ASC_ISSUER_ID:-}" ] || [ -z "${ASC_KEY_P8:-}" ]; then
  echo "No App Store Connect credentials: unsigned device archive only, nothing is uploaded."
  run "$out/archive.log" xcodebuild archive -project "$project" -scheme "$scheme" \
    -configuration Release -destination 'generic/platform=iOS' -archivePath "$archive" \
    CODE_SIGNING_ALLOWED=NO CURRENT_PROJECT_VERSION="$build"
  echo "Unsigned $scheme archive built (build $build)."
  exit 0
fi

key="$out/AuthKey_${ASC_KEY_ID}.p8"
( umask 077; printf '%s\n' "$ASC_KEY_P8" > "$key" )
trap 'rm -f "$key"' EXIT
auth=(-allowProvisioningUpdates
      -authenticationKeyPath "$key"
      -authenticationKeyID "$ASC_KEY_ID"
      -authenticationKeyIssuerID "$ASC_ISSUER_ID")

# Automatic signing with the API key: Xcode registers the app and extension IDs, the App Group and
# the profiles it needs, and uses Apple's cloud-managed certificates.
run "$out/archive.log" xcodebuild archive -project "$project" -scheme "$scheme" \
  -configuration Release -destination 'generic/platform=iOS' -archivePath "$archive" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$build" \
  "${auth[@]}"

cat > "$out/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>${APPLE_TEAM_ID}</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST

# destination=upload: the export signs for distribution and sends the build to App Store Connect.
run "$out/export.log" xcodebuild -exportArchive -archivePath "$archive" \
  -exportPath "$out/export" -exportOptionsPlist "$out/ExportOptions.plist" "${auth[@]}"

echo "Uploaded $scheme build $build. It appears in TestFlight once Apple has processed it (usually 5 to 30 minutes)."
