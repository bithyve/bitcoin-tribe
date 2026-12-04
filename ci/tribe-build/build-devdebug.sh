#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077

tooling="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$1" && pwd)"
work="$RUNNER_TEMP/tribe-release-work"
export GRADLE_USER_HOME="$work/gradle"
export TRIBE_QA_RGB_MAVEN="$work/maven"
TRIBE_QA_ANDROID_ROOT="$(cd "$app/android" && pwd -P)"
export TRIBE_QA_ANDROID_ROOT ENVFILE=.env LC_ALL=C

python3 "$tooling/stage.py" verify-source "$app"
python3 - "$app/.env" <<'PY'
from pathlib import Path
import re
import sys

contents = Path(sys.argv[1]).read_bytes()
assert re.search(rb"(?m)^\s*ENVIRONMENT\s*=\s*[\x22\x27]?DEVELOPMENT[\x22\x27]?\s*$", contents)
print("devdebug_testnet4_default_verified=true")
PY
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > "$app/android/local.properties"
if ! (
  cd "$app/android"
  ./gradlew --no-daemon --console=plain --init-script "$tooling/use-private-rgb.gradle" \
    -PreactNativeArchitectures=arm64-v8a :app:verifyPrivateRgb :app:assembleDevDebug
) > "$work/android-build.log" 2>&1; then
  python3 "$tooling/diagnose-gradle.py" "$work/android-build.log"
  python3 "$tooling/seal-gradle-failure.py" "$app" "$work/android-build.log" || true
  exit 1
fi

sdk_tools="$ANDROID_HOME/build-tools/36.0.0"
apk="$app/android/app/build/outputs/apk/dev/debug/app-dev-debug.apk"
test -s "$apk"
"$sdk_tools/apksigner" verify --print-certs "$apk" > "$work/android-debug-certificate.log" 2>&1
"$sdk_tools/zipalign" -c -P 16 4 "$apk" > "$work/android-debug-align.log" 2>&1
"$sdk_tools/aapt2" dump badging "$apk" > "$work/android-debug-manifest.log" 2>&1

python3 - "$tooling/pins.json" "$apk" "$work" <<'PY'
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile

pins = json.loads(Path(sys.argv[1]).read_text())
work = Path(sys.argv[3])
signatures = (work / "android-debug-certificate.log").read_text()
certs = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]{64})$", signatures, re.M)
assert [value.lower() for value in certs] == [pins["android_debug_cert_sha256"]]
identity = (work / "android-debug-manifest.log").read_text()
assert re.search(r"^package: name='com\.bithyve\.tribe\.dev' versionCode='309' versionName='0\.6\.5'(?:\s|$)", identity, re.M)
assert re.search(r"^targetSdkVersion:'36'$", identity, re.M)
with ZipFile(sys.argv[2]) as apk:
    native = [name for name in apk.namelist() if name.startswith("lib/") and name.endswith(".so")]
    assert len(native) == 40 and all(name.startswith("lib/arm64-v8a/") for name in native)
    rgb = apk.read("lib/arm64-v8a/librgblibuniffi.so")
    assert sha256(rgb).hexdigest() == pins["android_rgb_elf_sha256"]
    hm = apk.read("assets/index.android.bundle")
    assert b"https://bitcointribe.app/privacy-policy/" in hm
    print("devdebug_hermes_sha256=" + sha256(hm).hexdigest())
print("devdebug_package=com.bithyve.tribe.dev version=0.6.5 build=309 api=36 abi=arm64-v8a")
print("devdebug_privacy_policy_url_present=true")
print("devdebug_signer_sha256=" + pins["android_debug_cert_sha256"])
PY
python3 "$tooling/stage.py" seal android-devdebug "$apk" /usr/bin/openssl
