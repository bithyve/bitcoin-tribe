#!/usr/bin/env python3
"""Stage the existing Android keystore in an isolated runner directory."""
import base64
import os
from pathlib import Path
import re
import subprocess
import tempfile

os.umask(0o077)

try:
    secret = os.environ.pop("TRIBE_ANDROID_KEY")
    payload = base64.b64decode("".join(secret.split()), validate=True)
    if not payload or len(payload) > 8 * 1024 * 1024:
        raise ValueError()
    with tempfile.TemporaryDirectory(prefix="tribe-upload-check.", dir=os.environ["RUNNER_TEMP"]) as private:
        keystore = Path(private) / "upload.jks"
        keystore.write_bytes(payload)
        result = subprocess.run(
            ["java", str(Path(__file__).with_name("CheckAndroid.java")), str(keystore)],
            check=False, capture_output=True, text=True,
        )
        allowed = ("android_upload_private_key_accessible=true", "android_upload_cert_sha256=",
                   "android_upload_cert_independent_pin=", "android_signing_preflight_failed_stage=")
        for entry in (result.stdout + result.stderr).splitlines():
            if any(entry.startswith(prefix) for prefix in allowed) and re.fullmatch(r"[a-z0-9_]{8,64}=[a-z0-9_]{3,64}", entry):
                print(entry)
        if result.returncode and "android_signing_preflight_failed_stage=" not in result.stderr:
            print("android_signing_preflight_failed_stage=java")
        raise SystemExit(result.returncode)
except Exception:
    print("android_signing_preflight_failed_stage=decode")
    raise SystemExit(1)
