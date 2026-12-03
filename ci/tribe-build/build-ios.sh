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
export FASTLANE_SKIP_UPDATE_CHECK=1
export FASTLANE_DISABLE_COLORS=1
export FASTLANE_OPT_OUT_USAGE=1
export GIT_TERMINAL_PROMPT=0
export BUNDLE_GEMFILE="$tooling/Gemfile"
export BUNDLE_FROZEN=true
export BUNDLE_PATH="$work/bundler"

python3 "$tooling/stage.py" verify-source "$app"
cd "$app/ios"
test -n "$MATCH_GIT_URL"
test -n "$MATCH_PASSWORD"
test -n "$APPLE_TEAM_ID"
keychain="tribe-qa-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
export KEYCHAIN_PASSWORD
KEYCHAIN_PASSWORD="$("$openssl" rand -hex 24)"
export MATCH_KEYCHAIN_PASSWORD="$KEYCHAIN_PASSWORD"
trap 'security delete-keychain "$keychain" >/dev/null 2>&1 || true' EXIT
bundle exec fastlane run create_keychain "name:$keychain" unlock:true default_keychain:true \
  add_to_search_list:true timeout:3600 > "$work/ios-keychain.log" 2>&1 ||
  { echo "iOS ephemeral keychain creation failed"; exit 1; }
bundle exec fastlane match appstore --readonly --app_identifier com.bithyve.tribe \
  --keychain_name "$keychain" --team_id "$APPLE_TEAM_ID" > "$work/ios-match.log" 2>&1 ||
  { echo "iOS read-only signing assets resolution failed"; exit 1; }
unset MATCH_GIT_URL MATCH_PASSWORD MATCH_KEYCHAIN_PASSWORD KEYCHAIN_PASSWORD

xcodebuild -workspace tribe.xcworkspace -scheme tribe -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/Tribe.xcarchive" \
  -derivedDataPath "$work/xcode-build" archive > "$work/ios-archive.log" 2>&1 ||
  {
    code=$?
    python3 "$tooling/diagnose-ios.py" archive "$work/ios-archive.log"
    python3 "$tooling/seal-ios-failure.py" "$app" archive "$openssl" "$code" || true
    exit "$code"
  }
echo "Production iOS archive completed"
python3 - "$work/ExportOptions.plist" <<'PY'
from pathlib import Path
from os import environ
from sys import argv
import plistlib

Path(argv[1]).write_bytes(plistlib.dumps({
    "method": "app-store-connect",
    "destination": "export",
    "signingStyle": "manual",
    "teamID": environ["APPLE_TEAM_ID"],
    "signingCertificate": "Apple Distribution",
    "provisioningProfiles": {"com.bithyve.tribe": "match AppStore com.bithyve.tribe"},
    "manageAppVersionAndBuildNumber": False,
    "stripSwiftSymbols": True,
}))
PY
xcodebuild -exportArchive -archivePath "$work/Tribe.xcarchive" -exportPath "$work/export" \
  -exportOptionsPlist "$work/ExportOptions.plist" > "$work/ios-export.log" 2>&1 ||
  {
    code=$?
    python3 "$tooling/diagnose-ios.py" export "$work/ios-export.log"
    python3 "$tooling/seal-ios-failure.py" "$app" export "$openssl" "$code" || true
    exit "$code"
  }
echo "Production iOS export completed"

fail_validation() {
  printf 'ios_failed_stage=ipa_validation ios_failure_class=%s\n' "$1"
  exit 1
}

shopt -s nullglob
packages=("$work/export/"*.ipa)
test "${#packages[@]}" -eq 1 || fail_validation ipa_inventory
binary="${packages[0]}"
test -s "$binary" || fail_validation empty_ipa
mkdir "$work/ipa-check"
ditto -x -k "$binary" "$work/ipa-check" > "$work/ios-package.log" 2>&1 ||
  fail_validation ipa_extract
apps=("$work/ipa-check/Payload/"*.app)
test "${#apps[@]}" -eq 1 || fail_validation app_inventory
product="${apps[0]}"
codesign --verify --strict --deep "$product" > "$work/ios-signature.log" 2>&1 ||
  fail_validation code_signature
security cms -D -i "$product/embedded.mobileprovision" > "$work/ipa-profile.plist" 2> "$work/ios-profile.log" ||
  fail_validation embedded_profile
codesign --display --extract-certificates="$work/ipa-cert-" "$product" > "$work/ios-cert.log" 2>&1 ||
  fail_validation signing_certificate_extraction
test -s "$work/ipa-cert-0" || fail_validation signing_certificate_missing
python3 - "$product/Info.plist" "$work/ipa-profile.plist" "$work/ipa-cert-0" > "$work/ios-validation.log" 2>&1 <<'PY' ||
  fail_validation package_or_profile_metadata
from datetime import datetime
from os import environ
from pathlib import Path
import plistlib
from sys import argv

app = plistlib.loads(Path(argv[1]).read_bytes())
profile = plistlib.loads(Path(argv[2]).read_bytes())
leaf = Path(argv[3]).read_bytes()
assert (app["CFBundleIdentifier"], app["CFBundleShortVersionString"], app["CFBundleVersion"]) == (
    "com.bithyve.tribe", "0.6.5", "308",
)
expected_team = environ["APPLE_TEAM_ID"]
entitlements = profile["Entitlements"]
assert expected_team in profile["TeamIdentifier"]
assert entitlements["application-identifier"] in {
    prefix + ".com.bithyve.tribe" for prefix in profile["ApplicationIdentifierPrefix"]
}
assert not entitlements.get("get-task-allow", False)
assert not profile.get("ProvisionedDevices") and not profile.get("ProvisionsAllDevices")
assert profile["ExpirationDate"] > datetime.utcnow()
assert leaf in profile["DeveloperCertificates"]
PY
unset APPLE_TEAM_ID
executable="$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$product/Info.plist" 2> "$work/ios-executable.log")" ||
  fail_validation executable_name
test "$(xcrun lipo -archs "$product/$executable" 2> "$work/ios-architecture.log")" = arm64 ||
  fail_validation executable_architecture
echo "App Store IPA identity com.bithyve.tribe 0.6.5 (308) verified with ARM64 executable"
python3 "$tooling/stage.py" seal ios "$binary" "$openssl"
