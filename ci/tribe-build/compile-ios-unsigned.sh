#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077
tooling="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$1" && pwd)"
work="$RUNNER_TEMP/tribe-release-work"
openssl="$(brew --prefix openssl@3)/bin/openssl"
export ENVFILE=.env
export LANG=en_US.UTF-8

python3 "$tooling/stage.py" verify-source "$app"
cd "$app/ios"
xcodebuild -workspace tribe.xcworkspace -scheme tribe -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/Tribe.xcarchive" \
  -derivedDataPath "$work/xcode-build" CODE_SIGNING_ALLOWED=NO LD_GENERATE_MAP_FILE=YES \
  archive > "$work/ios-archive.log" 2>&1 || {
    code=$?
    python3 "$tooling/diagnose-ios.py" archive "$work/ios-archive.log"
    python3 "$tooling/seal-ios-failure.py" "$app" archive "$openssl" "$code" || true
    exit "$code"
  }
echo 'Production iOS unsigned archive compiled'

fail_validation() {
  printf 'ios_failed_stage=unsigned_archive_validation ios_failure_class=%s\n' "$1"
  exit 1
}

shopt -s nullglob
products=("$work/Tribe.xcarchive/Products/Applications/"*.app)
test "${#products[@]}" -eq 1 || fail_validation application_inventory
product="${products[0]}"
python3 "$tooling/verify-ios-309-archive.py" "$product" "$work/xcode-build" ||
  fail_validation bundle_hermes_or_rgb
executable="$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$product/Info.plist" 2>/dev/null)" ||
  fail_validation executable_name
test "$(xcrun lipo -archs "$product/$executable" 2>/dev/null)" = arm64 ||
  fail_validation executable_architecture
test ! -e "$product/embedded.mobileprovision" || fail_validation unexpected_provisioning_profile
echo 'com.bithyve.tribe 0.6.5 (309) unsigned ARM64 archive verified'
tar -czf "$work/Tribe.xcarchive.tar.gz" -C "$work" Tribe.xcarchive || fail_validation archive_packaging
python3 "$tooling/stage.py" seal ios-archive "$work/Tribe.xcarchive.tar.gz" "$openssl"
