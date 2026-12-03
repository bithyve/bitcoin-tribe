#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C

sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
if [[ ! -d "$sdk_root" ]]; then
  echo "android_sdk_failed_stage=sdk_root_missing"
  exit 1
fi
sdk_root="$(cd "$sdk_root" && pwd -P)"
export ANDROID_HOME="$sdk_root" ANDROID_SDK_ROOT="$sdk_root"
ndk="$sdk_root/ndk/27.1.12297006"
log="${1:?Expected a private SDK installer log path}"

platform_ready() {
  [[ -s "$sdk_root/platforms/android-36/android.jar" ]]
}

build_tools_ready() {
  [[ -x "$sdk_root/build-tools/36.0.0/aapt2" && -x "$sdk_root/build-tools/36.0.0/apksigner" ]]
}

ndk_ready() {
  [[ -x "$ndk/ndk-build" && -s "$ndk/source.properties" ]] &&
    grep -Eq '^Pkg\.Revision[[:space:]]*=[[:space:]]*27\.1\.12297006[[:space:]]*$' "$ndk/source.properties"
}

missing=()
platform_ready || missing+=('platforms;android-36')
build_tools_ready || missing+=('build-tools;36.0.0')
ndk_ready || missing+=('ndk;27.1.12297006')
printf 'android_sdk_missing_package_count=%s\n' "${#missing[@]}"
if (( ${#missing[@]} )); then
  printf 'android_sdk_missing_package=%s\n' "${missing[@]}"
  manager="$sdk_root/cmdline-tools/latest/bin/sdkmanager"
  if [[ ! -x "$manager" ]]; then
    manager="$(command -v sdkmanager || true)"
  fi
  if [[ -z "$manager" || ! -x "$manager" ]]; then
    echo "android_sdk_failed_stage=sdkmanager_missing"
    exit 1
  fi
  if [[ ! -s "$sdk_root/licenses/android-sdk-license" ]]; then
    echo "android_sdk_failed_stage=existing_license_unavailable"
    exit 1
  fi
  if "$manager" --sdk_root="$sdk_root" --install "${missing[@]}" </dev/null > "$log" 2>&1; then
    echo "android_sdk_install=completed"
  else
    code=$?
    reason=unclassified
    if grep -Eqi 'licenses? (have |has )?not (been )?accepted|license.*(agree|accept)|accept.*license' "$log"; then
      reason=license_not_preaccepted
    elif grep -Eqi 'no space left on device|disk quota exceeded' "$log"; then
      reason=disk_space
    elif grep -Eqi 'permission denied|not writable|could not create|access is denied' "$log"; then
      reason=permission
    elif grep -Eqi 'failed to find package|package.*not (available|found)|package does not exist' "$log"; then
      reason=package_unavailable
    elif grep -Eqi 'UnknownHostException|SocketTimeoutException|SSLHandshakeException|failed to download|failed to fetch|IO exception' "$log"; then
      reason=network
    elif grep -Eqi 'JAVA_HOME|UnsupportedClassVersionError|could not find.*java|NoClassDefFoundError' "$log"; then
      reason=java_runtime
    fi
    printf 'android_sdk_failed_stage=install\nandroid_sdk_failure_class=%s\nandroid_sdk_manager_exit=%s\n' "$reason" "$code"
    exit 1
  fi
else
  echo "android_sdk_install=not_needed"
fi

if ! platform_ready || ! build_tools_ready || ! ndk_ready; then
  echo "android_sdk_failed_stage=installed_packages_unverified"
  exit 1
fi
printf 'ANDROID_HOME=%s\nANDROID_SDK_ROOT=%s\n' "$sdk_root" "$sdk_root" >> "$GITHUB_ENV"
echo "android_sdk_verified_platform=36 build_tools=36.0.0 ndk=27.1.12297006"
