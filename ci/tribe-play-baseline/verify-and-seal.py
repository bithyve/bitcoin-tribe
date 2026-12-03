#!/usr/bin/env python3
"""Verify the downloaded Play APK and return only a CMS-encrypted package."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
from zipfile import ZipFile

PACKAGE = "com.bithyve.tribe"
BUILD = "307"
VERSION = "0.6.4"
RECIPIENT_PIN = "8e5160c2816a4820e9e9d831bf41a824c920fee6a1400189f7448730bdae0e4b"


def hash_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as binary:
        for block in iter(lambda: binary.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def require(ok):
    if not ok:
        raise ValueError()


def verify_identity(badging, signatures, names, expected):
    package_lines = [line for line in badging.splitlines() if line.startswith("package: ")]
    require(len(package_lines) == 1)
    attributes = dict(re.findall(r"\b(name|versionCode|versionName)='([^']*)'", package_lines[0]))
    require(attributes == {"name": PACKAGE, "versionCode": BUILD, "versionName": VERSION})
    require(any(re.fullmatch(r"lib/arm64-v8a/[^/]+\.so", item) for item in names))
    certificates = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})\s*$",
                              signatures, re.I | re.M)
    require(re.fullmatch(r"[a-f0-9]{64}", expected) and [i.lower() for i in certificates] == [expected])


def main(work, sdk):
    apk = work / "tribe-play-307.apk"
    expected = (work / "play-signer.sha256").read_text().strip()
    cert = Path(__file__).with_name("recipient.cert.pem")
    require(hash_file(cert) == RECIPIENT_PIN)
    tools = sdk / "build-tools/36.0.0"
    badging = subprocess.check_output([str(tools / "aapt2"), "dump", "badging", str(apk)],
                                      stderr=subprocess.DEVNULL, text=True)
    signatures = subprocess.check_output([str(tools / "apksigner"), "verify", "--print-certs", str(apk)],
                                         stderr=subprocess.DEVNULL, text=True)
    with ZipFile(apk) as archive:
        verify_identity(badging, signatures, archive.namelist(), expected)
    print("play_307_apk_identity_verified=true")
    print("play_307_apk_play_signer_sha256=" + expected)
    attestation = work / "artifact.json"
    attestation.write_text(json.dumps({
        "name": apk.name, "package": PACKAGE, "version_name": VERSION, "version_code": int(BUILD),
        "abi_verified": "arm64-v8a", "apk_sha256": hash_file(apk), "apk_bytes": apk.stat().st_size,
        "play_signing_cert_sha256": expected,
    }, sort_keys=True) + "\n")

    archive_path = work / "baseline.tar"
    with tarfile.open(archive_path, "x") as archive:
        archive.add(apk, arcname=apk.name, recursive=False)
        archive.add(attestation, arcname=attestation.name, recursive=False)
    out = Path(os.environ["RUNNER_TEMP"]) / "tribe-play-307.tar.cms"
    subprocess.run(["openssl", "cms", "-encrypt", "-binary", "-aes-256-gcm", "-stream", "-outform", "DER",
                    "-in", str(archive_path), "-out", str(out), "-recip", str(cert),
                    "-keyopt", "rsa_padding_mode:oaep", "-keyopt", "rsa_oaep_md:sha256"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    print("play_307_ciphertext_sha256=" + hash_file(out))


if __name__ == "__main__":
    os.umask(0o077)
    os.environ["LC_ALL"] = "C"
    try:
        main(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        print("play_307_failed_stage=verify_or_encrypt")
        raise SystemExit(1)
