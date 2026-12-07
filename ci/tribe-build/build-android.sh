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
export TRIBE_QA_ANDROID_ROOT
export ENVFILE=.env
export LC_ALL=C
export JAVA_TOOL_OPTIONS="-Duser.language=en -Duser.country=US"

python3 "$tooling/stage.py" verify-source "$app"
python3 "$tooling/stage.py" android-credentials
unset TRIBE_ANDROID_KEY TRIBE_ANDROID_STORE_PASSWORD TRIBE_ANDROID_KEY_ALIAS TRIBE_ANDROID_KEY_PASSWORD
test -d "$ANDROID_HOME/platforms/android-36"
test -d "$ANDROID_HOME/build-tools/36.0.0"
test -d "$ANDROID_HOME/ndk/27.1.12297006"
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > "$app/android/local.properties"
(
  cd "$app/android"
  ./gradlew --no-daemon --console=plain --init-script "$tooling/use-private-rgb.gradle" \
    -PreactNativeArchitectures=arm64-v8a :app:verifyPrivateRgb :app:bundleProductionRelease
) > "$work/android-build.log" 2>&1 || {
  code=$?
  echo "Production Android build failed"
  python3 "$tooling/diagnose-gradle.py" "$work/android-build.log"
  python3 "$tooling/seal-gradle-failure.py" "$app" "$work/android-build.log" || true
  printf 'android_gradle_exit=%s\n' "$code"
  exit "$code"
}
python3 "$tooling/stage.py" verify-source "$app"
git -C "$app" diff --exit-code --quiet HEAD
binary="$app/android/app/build/outputs/bundle/productionRelease/app-production-release.aab"
test -s "$binary"
jarsigner -verify "$binary" > "$work/android-signature.log" 2>&1 || { echo "AAB signature validation failed"; exit 1; }
grep -q '^jar verified\.' "$work/android-signature.log"
expected="$(python3 "$tooling/stage.py" config-value android_upload_cert_sha256)"
keytool -printcert -jarfile "$binary" > "$work/android-certificate.log" 2>&1
actual="$(awk '/SHA256:/{gsub(/:/,"",$2); print tolower($2); exit}' "$work/android-certificate.log")"
test "$actual" = "$expected"
echo "AAB upload signing certificate matches reviewed fingerprint"

jar="$work/bundletool-all-1.18.2.jar"
curl -fsSL --max-time 90 --output "$jar" https://github.com/google/bundletool/releases/download/1.18.2/bundletool-all-1.18.2.jar
printf '%s  %s\n' 378b5434cd1378bef6b2bc527b8c7f0ff2584b273830335bce54d6d0813c8584 "$jar" | sha256sum -c - >/dev/null
java -jar "$jar" validate --bundle="$binary" > "$work/android-validate.log" 2>&1
java -jar "$jar" dump manifest --bundle="$binary" > "$work/android-manifest.xml" 2> "$work/android-manifest.log"
expected_rgb="$(python3 "$tooling/stage.py" config-value android_rgb_elf_sha256)"
python3 - "$binary" "$work/android-manifest.xml" "$expected_rgb" <<'PY'
from collections import Counter
import hashlib
from zipfile import ZipFile
from xml.etree.ElementTree import parse
import sys

manifest = parse(sys.argv[2]).getroot()
native = "{http://schemas.android.com/apk/res/android}"
assert manifest.attrib["package"] == "com.bithyve.tribe"
assert manifest.attrib[native+"versionName"] == "0.6.5"
assert manifest.attrib[native+"versionCode"] == "310"
assert manifest.find("uses-sdk").get(native+"targetSdkVersion") == "36"
with ZipFile(sys.argv[1]) as bundle:
    libraries = [n for n in bundle.namelist() if n.startswith("base/lib/") and n.endswith(".so")]
    counts = Counter(name.split("/")[2] for name in libraries)
    known_abis = ("arm64-v8a", "armeabi-v7a", "x86", "x86_64", "armeabi", "mips", "mips64", "riscv64")
    for abi in known_abis:
        if counts[abi]:
            print(f"aab_native_libraries_{abi}={counts[abi]}")
    unknown_count = sum(count for abi, count in counts.items() if abi not in known_abis)
    print(f"aab_native_libraries_unknown={unknown_count}")
    assert counts == {"arm64-v8a": 40}, "unexpected AAB ABI or native library count"
    rgb = "base/lib/arm64-v8a/librgblibuniffi.so"
    assert hashlib.sha256(bundle.read(rgb)).hexdigest() == sys.argv[3], "unexpected RGB library"
    hm = bundle.read("base/assets/index.android.bundle")
    assert b"https://bitcointribe.app/privacy-policy/" in hm, "privacy policy URL missing from bundle"
    print("aab_rgb_elf_sha256=" + sys.argv[3])
    print("aab_hermes_sha256=" + hashlib.sha256(hm).hexdigest())
    print("aab_privacy_policy_url_present=true")
PY
echo "AAB identity com.bithyve.tribe 0.6.5 (310) verified with ARM64 RGB library"
python3 "$tooling/stage.py" seal android "$binary" /usr/bin/openssl
