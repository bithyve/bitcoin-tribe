#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077
tooling="$(cd "$(dirname "$0")" && pwd)"
cd "$tooling"
export BUNDLE_GEMFILE="$tooling/Gemfile"
test -n "$MATCH_GIT_URL"
test -n "$MATCH_PASSWORD"
test -n "$APPLE_TEAM_ID"
export BUNDLE_FROZEN=true
export FASTLANE_DISABLE_COLORS=1
export FASTLANE_OPT_OUT_USAGE=1
export FASTLANE_SKIP_UPDATE_CHECK=1
export GIT_TERMINAL_PROMPT=0
openssl="$(brew --prefix openssl@3)/bin/openssl"
export KEYCHAIN_PASSWORD
KEYCHAIN_PASSWORD="$("$openssl" rand -hex 24)"
export MATCH_KEYCHAIN_PASSWORD="$KEYCHAIN_PASSWORD"
keychain="tribe-credential-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
db="$HOME/Library/Keychains/$keychain-db"
trap 'security delete-keychain "$db" >/dev/null 2>&1 || true' EXIT
bundle exec fastlane run create_keychain "name:$keychain" unlock:true default_keychain:true   add_to_search_list:true timeout:900 > "$RUNNER_TEMP/tribe-keychain.log" 2>&1 ||
  { echo "ios_signing_preflight_failed_stage=keychain"; exit 1; }
bundle exec fastlane match appstore --readonly --app_identifier com.bithyve.tribe   --team_id "$APPLE_TEAM_ID" --keychain_name "$keychain" > "$RUNNER_TEMP/tribe-match.log" 2>&1 ||
  {
    echo "ios_signing_preflight_failed_stage=match_readonly"
    if grep -Eqi 'certificate[^[:cntrl:]]{0,180}(expired|no longer valid|not valid)|(expired|no longer valid)[^[:cntrl:]]{0,180}certificate' "$RUNNER_TEMP/tribe-match.log"; then
      echo 'ios_match_failure_class=expired_certificate'
    elif grep -Eqi 'provisioning profile[^[:cntrl:]]{0,180}(expired|no longer valid|not valid)|(expired|no longer valid)[^[:cntrl:]]{0,180}provisioning profile' "$RUNNER_TEMP/tribe-match.log"; then
      echo 'ios_match_failure_class=expired_profile'
    elif grep -Eqi 'no suitable certificates|couldn.t find a valid certificate|no valid code signing certificates found|No code signing identity found' "$RUNNER_TEMP/tribe-match.log"; then
      echo 'ios_match_failure_class=no_valid_certificate'
    elif grep -Fq 'No matching provisioning profiles found' "$RUNNER_TEMP/tribe-match.log"; then
      echo 'ios_match_failure_class=no_matching_profile'
    else
      echo 'ios_match_failure_class=unclassified'
    fi
    exit 1
  }
unset MATCH_PASSWORD MATCH_GIT_URL MATCH_KEYCHAIN_PASSWORD KEYCHAIN_PASSWORD
python3 "$tooling/check-ios-profile.py" "$db"
