#!/usr/bin/env python3
"""Check the exact Match-provisioned iOS app certificate without signing anything."""
from datetime import datetime
import hashlib
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys


def app_store_profile(profile, team, bundle):
    entitlements = profile.get("Entitlements", {})
    app_id = entitlements.get("application-identifier")
    prefixes = profile.get("ApplicationIdentifierPrefix", [])
    return (
        profile.get("Name") == f"match AppStore {bundle}"
        and team in profile.get("TeamIdentifier", [])
        and isinstance(app_id, str) and app_id in {prefix + "." + bundle for prefix in prefixes}
        and not entitlements.get("get-task-allow", False)
        and not profile.get("ProvisionedDevices")
        and not profile.get("ProvisionsAllDevices")
    )


def check(keychain):
    team = os.environ["APPLE_TEAM_ID"]
    if not team:
        raise ValueError("missing team")
    ids = subprocess.check_output(
        ["security", "find-identity", "-p", "codesigning", "-v", keychain],
        text=True, stderr=subprocess.DEVNULL,
    )
    still_valid = set(re.findall(r"^\s*\d+\) ([0-9A-Fa-f]{40})\s+", ids, re.MULTILINE))
    still_valid = {item.lower() for item in still_valid}
    found = valid = paired = 0
    roots = [
        Path.home() / "Library/Developer/Xcode/UserData/Provisioning Profiles",
        Path.home() / "Library/MobileDevice/Provisioning Profiles",
    ]
    seen = set()
    for root in roots:
        for file in root.glob("*.mobileprovision"):
            payload = file.read_bytes()
            digest = hashlib.sha256(payload).digest()
            if digest in seen:
                continue
            seen.add(digest)
            decoded = subprocess.run(
                ["security", "cms", "-D", "-i", str(file)],
                capture_output=True, check=False,
            )
            if decoded.returncode:
                continue
            profile = plistlib.loads(decoded.stdout)
            if not app_store_profile(profile, team, "com.bithyve.tribe"):
                continue
            found += 1
            if profile["ExpirationDate"] <= datetime.utcnow():
                continue
            valid += 1
            cert_hashes = {hashlib.sha1(cert).hexdigest() for cert in profile["DeveloperCertificates"]}
            if not cert_hashes.isdisjoint(still_valid):
                paired += 1
    print(f"ios_tribe_app_store_profiles={found}")
    print(f"ios_tribe_unexpired_app_store_profiles={valid}")
    print(f"ios_tribe_profiles_with_valid_identity={paired}")
    return 0 if paired else 1


if __name__ == "__main__":
    try:
        raise SystemExit(check(sys.argv[1]))
    except Exception:
        print("ios_signing_preflight_failed_stage=profile_validation")
        raise SystemExit(1)
