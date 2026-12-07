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
export BUNDLE_GEMFILE="$tooling/Gemfile"
export BUNDLE_FROZEN=true
export BUNDLE_PATH="$work/bundler"

python3 "$tooling/stage.py" verify-source "$app"
cd "$app/ios"
start=$SECONDS
bundle exec fastlane run build_app "workspace:tribe.xcworkspace" "scheme:tribe" \
  "configuration:Release" "clean:true" "export_method:app-store" \
  "destination:generic/platform=iOS" "archive_path:$work/Tribe.xcarchive" \
  "derived_data_path:$work/xcode-build" "output_directory:$work" \
  "buildlog_path:$work/fastlane-build-logs" "skip_codesigning:true" \
  "skip_profile_detection:true" "skip_package_ipa:true" \
  "xcargs:-verbose CODE_SIGNING_ALLOWED=NO" > "$work/ios-archive.log" 2>&1 || {
    code=$?
    python3 "$tooling/diagnose-ios.py" archive "$work/ios-archive.log"
    python3 "$tooling/seal-ios-failure.py" "$app" archive "$openssl" "$code" || true
    exit "$code"
  }
printf 'ios_310_fastlane_gym_archive_complete=true duration_seconds=%s\n' "$((SECONDS - start))"

fail_validation() {
  printf 'ios_failed_stage=unsigned_archive_validation ios_failure_class=%s\n' "$1"
  exit 1
}

shopt -s nullglob
products=("$work/Tribe.xcarchive/Products/Applications/"*.app)
test "${#products[@]}" -eq 1 || fail_validation application_inventory
product="${products[0]}"
python3 "$tooling/verify-ios-310-archive.py" "$work/Tribe.xcarchive" "$product" ||
  fail_validation bundle_hermes_or_rgb
printf 'ios_310_unsigned_arm64_archive_verified=true\n'
tar -czf "$work/Tribe.xcarchive.tar.gz" -C "$work" Tribe.xcarchive || fail_validation archive_packaging
python3 "$tooling/stage.py" seal ios-archive "$work/Tribe.xcarchive.tar.gz" "$openssl"
printf 'archive_ready=true\n' >> "$GITHUB_OUTPUT"
