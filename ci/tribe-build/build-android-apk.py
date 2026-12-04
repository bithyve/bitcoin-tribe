#!/usr/bin/env python3
"""Derive and verify the companion APK from the AAB already sealed by this runner."""

from hashlib import sha256
import json
import os
from pathlib import Path
import re
from shutil import copyfileobj
import stat
import subprocess
import sys
from zipfile import ZipFile

from stage import WORK, require, seal, verify_source
from transport import hash_file


BUNDLETOOL = "bundletool-all-1.18.2.jar"
BUNDLETOOL_SHA256 = "378b5434cd1378bef6b2bc527b8c7f0ff2584b273830335bce54d6d0813c8584"
RGB_LIBRARY = "lib/arm64-v8a/librgblibuniffi.so"
HERMES_BUNDLE = "assets/index.android.bundle"


def verified_aab(app, pins):
    bundle = app / "android/app/build/outputs/bundle/productionRelease/app-production-release.aab"
    receipt = json.loads((WORK / "artifact.json").read_text())
    digest, size = hash_file(bundle)
    require(receipt == {
        "platform": "android", "name": "tribe-309.aab", "size": size, "sha256": digest,
        "app_commit": pins["app_commit"], "sdk_commit": pins["sdk_commit"],
        "native_manifest_sha256": pins["native_manifest_sha256"],
        "native_artifact_app_commit": pins["native_artifact_app_commit"],
        "package": "com.bithyve.tribe", "version": "0.6.5", "build": 309,
    })
    return bundle, digest


def payload_hashes(archive, prefix):
    names = archive.namelist()
    libraries = [name for name in names if name.startswith(prefix + "lib/") and name.endswith(".so")]
    require(prefix + RGB_LIBRARY in libraries)
    require(len(set(libraries)) == len(libraries))
    require(all(re.fullmatch(re.escape(prefix) + r"lib/arm64-v8a/[^/]+\.so", name) for name in libraries))
    require(names.count(prefix + HERMES_BUNDLE) == 1)
    entries = {}
    for name in libraries + [prefix + HERMES_BUNDLE]:
        with archive.open(name) as stream:
            digest = sha256()
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        entries[name.removeprefix(prefix)] = digest.hexdigest()
    return entries


def build_apk(bundle, tools):
    jar = WORK / BUNDLETOOL
    require(hash_file(jar)[0] == BUNDLETOOL_SHA256)
    credentials = WORK / "android-apk-signing"
    for path in (WORK / "upload.jks", credentials / "store.password",
                 credentials / "key.password", credentials / "key.alias"):
        require(path.is_file() and not path.is_symlink() and stat.S_IMODE(path.stat().st_mode) == 0o600)
    apk_set = WORK / "tribe-309-universal.apks"
    with (WORK / "android-apk-build.log").open("xb") as log:
        subprocess.run([
            "java", "-jar", str(jar), "build-apks", f"--bundle={bundle}", f"--output={apk_set}",
            "--mode=universal", f"--aapt2={tools / 'aapt2'}", f"--ks={WORK / 'upload.jks'}",
            f"--ks-pass=file:{credentials / 'store.password'}",
            f"--key-pass=file:{credentials / 'key.password'}",
            "--ks-key-alias=" + (credentials / "key.alias").read_text(encoding="utf-8"),
        ], stdout=log, stderr=subprocess.STDOUT, check=True)
    apk = WORK / "tribe-309-arm64.apk"
    with ZipFile(apk_set) as archive:
        require([name for name in archive.namelist() if name.endswith(".apk")] == ["universal.apk"])
        with archive.open("universal.apk") as packaged, apk.open("xb") as output:
            copyfileobj(packaged, output)
    return apk


def verify_apk(apk, bundle, tools, signing_digest):
    signer = subprocess.check_output([str(tools / "apksigner"), "verify", "--print-certs", str(apk)],
                                     stderr=subprocess.STDOUT, text=True)
    certificates = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]{64})$", signer, re.M)
    require([certificate.lower() for certificate in certificates] == [signing_digest])
    subprocess.run([str(tools / "zipalign"), "-c", "-P", "16", "4", str(apk)],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    identity = subprocess.check_output([str(tools / "aapt"), "dump", "badging", str(apk)],
                                       stderr=subprocess.STDOUT, text=True)
    require(re.search(r"^package: name='com\.bithyve\.tribe' versionCode='309' versionName='0\.6\.5'(?:\s|$)",
                      identity, re.M))
    with ZipFile(bundle) as aab, ZipFile(apk) as companion:
        entries = payload_hashes(companion, "")
        require(entries == payload_hashes(aab, "base/"))
    print(f"apk_native_libraries_arm64_v8a={len(entries) - 1}")
    print(f"apk_upload_certificate_sha256={signing_digest}")
    print(f"apk_rgb_elf_sha256={entries[RGB_LIBRARY]}")
    print(f"apk_hermes_sha256={entries[HERMES_BUNDLE]}")


def main(app):
    pins = verify_source(app)
    bundle, source_digest = verified_aab(app, pins)
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools/36.0.0"
    apk = build_apk(bundle, tools)
    verify_apk(apk, bundle, tools, pins["android_upload_cert_sha256"])
    require(hash_file(bundle)[0] == source_digest)
    print(f"apk_source_aab_sha256={source_digest}")
    print(f"apk_sha256={hash_file(apk)[0]}")
    seal("android-apk", apk, "/usr/bin/openssl", source_aab_sha256=source_digest)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main(Path(sys.argv[1]).resolve())
    except Exception:
        print("Production Android companion APK build or verification failed", file=sys.stderr)
        raise SystemExit(1)
