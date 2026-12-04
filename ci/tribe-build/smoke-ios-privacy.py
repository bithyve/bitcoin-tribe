"""Drive the exact simulator build without uploading raw simulator diagnostics."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlsplit


WORK = Path(os.environ["RUNNER_TEMP"]) / "tribe-privacy-simulator"
MODEL = "com.apple.CoreSimulator.SimDeviceType.iPhone-16"
RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-4"
APP_ID = "com.bithyve.tribe.dev"
PRIVACY_LINK = "https://bitcointribe.app/privacy-policy/"
AXE_URL = "https://github.com/cameroncooke/AXe/releases/download/v2.2.0/AXe-macOS-v2.2.0-universal.tar.gz"
AXE_SHA256 = "456772eeec29cc3a4bcdf7f8fa46dfea39aa5e21350feea027e7e7c2f1c76922"
UUID = re.compile(r"[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}\Z")
POLICY_SECTIONS = (
    "Wallet information on your device",
    "Data used by online services",
    "Uninstalling and deleting data",
)


class SmokeError(Exception):
    pass


def command(stage, *args, timeout=25, allow_failure=False):
    with (WORK / (stage + ".stdout")).open("wb") as out:
        with (WORK / (stage + ".stderr")).open("wb") as err:
            try:
                result = subprocess.run(args, stdout=out, stderr=err, timeout=timeout)
            except subprocess.TimeoutExpired as error:
                if allow_failure:
                    return ""
                raise SmokeError(stage + "_timeout") from error
    if result.returncode:
        if allow_failure:
            return ""
        raise SmokeError(stage)
    return (WORK / (stage + ".stdout")).read_text(errors="replace")


def device():
    udid = (WORK / "device").read_text().strip()
    if not UUID.fullmatch(udid):
        raise SmokeError("device_identity")
    return udid


def axe_path():
    return (WORK / "axe_path").read_text().strip()


def flatten(node):
    if isinstance(node, dict):
        yield node
        yield from flatten(node.get("children", []))
    elif isinstance(node, list):
        for child in node:
            yield from flatten(child)


def accessibility(phase):
    raw = command(
        phase, axe_path(), "describe-ui", "--udid", device(), timeout=18,
        allow_failure=True,
    )
    if len(raw) > 4 * 1024 * 1024:
        raise SmokeError("accessibility_size")
    decoder = json.JSONDecoder()
    for start in re.finditer(r"(?m)^\s*[\[{]", raw):
        try:
            tree, _ = decoder.raw_decode(raw, start.end() - 1)
        except ValueError:
            continue
        return list(flatten(tree))
    return []


def node_text(node):
    return " ".join(
        value for key in ("AXLabel", "AXValue", "AXDescription", "AXURL")
        if isinstance((value := node.get(key)), str)
    ).strip()


def wait_for(phase, predicate, attempts=8):
    for _ in range(attempts):
        elements = accessibility(phase)
        if predicate(elements):
            return elements
        time.sleep(2)
    raise SmokeError(phase + "_unverified")


def exact_label(nodes, label):
    return any(
        node.get("AXLabel") == label and node.get("enabled") is not False
        for node in nodes
    )


def target_is_policy(text):
    parsed = urlsplit(text.rstrip("/"))
    return (
        parsed.scheme in ("https", "")
        and parsed.hostname in ("bitcointribe.app", "www.bitcointribe.app")
        and parsed.path == "/privacy-policy"
        and not parsed.query
        and not parsed.fragment
    )


def exact_observed_url(nodes):
    for node in nodes:
        for key in ("AXURL", "AXValue", "AXLabel"):
            value = node.get(key)
            if not isinstance(value, str):
                continue
            try:
                if target_is_policy(value):
                    return True
                if value.startswith(("bitcointribe.app/", "www.bitcointribe.app/")):
                    if target_is_policy("https://" + value):
                        return True
            except ValueError:
                continue
    return False


def has_policy(ui):
    text = " ".join(map(node_text, ui)).casefold()
    return all(section.casefold() in text for section in POLICY_SECTIONS)


def preflight():
    if command("architecture", "uname", "-m").strip() != "arm64":
        raise SmokeError("runner_architecture")
    if command("xcode_version", "xcodebuild", "-version").strip() != "Xcode 26.4.1\nBuild version 17E202":
        raise SmokeError("xcode_version")
    if command("xcode_sdk", "xcrun", "--sdk", "iphonesimulator", "--show-sdk-version").strip() != "26.4":
        raise SmokeError("simulator_sdk")
    app_stage = command(
        "site_live", "curl", "--fail", "--silent", "--location", "--proto", "=https",
        "--proto-redir", "=https", "--max-time", "15", "--output", "/dev/null",
        "--write-out", "%{url_effective}", PRIVACY_LINK, timeout=20,
    ).strip()
    if not target_is_policy(app_stage):
        raise SmokeError("policy_public_destination")
    print("ios_privacy_public_https=pass", flush=True)

    runtime_data = json.loads(command("runtimes", "xcrun", "simctl", "list", "-j", "runtimes", timeout=40))
    if not any(row.get("identifier") == RUNTIME and row.get("isAvailable") for row in runtime_data["runtimes"]):
        raise SmokeError("runtime_ios_26_4_unavailable")
    archive = WORK / "axe.tar.gz"
    command(
        "driver_download", "curl", "--fail", "--silent", "--location", "--proto", "=https",
        "--proto-redir", "=https", "--max-filesize", "80000000", "--max-time", "60",
        "--output", str(archive), AXE_URL, timeout=65,
    )
    with archive.open("rb") as compressed:
        digest = hashlib.file_digest(compressed, "sha256").hexdigest()
    if digest != AXE_SHA256:
        raise SmokeError("driver_digest")
    package = WORK / "driver"
    package.mkdir()
    command("driver_extract", "tar", "-xzf", str(archive), "-C", str(package))
    executables = [path for path in package.rglob("axe") if path.is_file() and not path.is_symlink()]
    if len(executables) != 1:
        raise SmokeError("driver_inventory")
    exe = str(executables[0])
    command("driver_signature", "codesign", "--verify", "--strict", exe)
    (WORK / "axe_path").write_text(exe)

    udid = command(
        "device_create", "xcrun", "simctl", "create", "Tribe Privacy QA 309", MODEL, RUNTIME,
        timeout=50,
    ).strip()
    if not UUID.fullmatch(udid):
        raise SmokeError("device_create_identity")
    (WORK / "device").write_text(udid)
    command("boot", "xcrun", "simctl", "boot", udid, timeout=45)
    command("bootstatus", "xcrun", "simctl", "bootstatus", udid, "-b", timeout=165)
    print("ios_privacy_simulator_boot=pass device=iPhone16 runtime=26.4 xcode=26.4.1", flush=True)
    command("system_policy_openurl", "xcrun", "simctl", "openurl", udid, PRIVACY_LINK, timeout=30)
    print("ios_privacy_system_openurl=accepted", flush=True)
    wait_for("system_policy_content", has_policy, attempts=4)
    print("ios_privacy_system_browser_content=pass", flush=True)
    # Clear the preflight page so it cannot satisfy the later in-app link assertion.
    command(
        "system_home_openurl", "xcrun", "simctl", "openurl", udid,
        "https://www.bitcointribe.app/", timeout=30,
    )
    wait_for("system_home_content", lambda ui: bool(ui) and not has_policy(ui), attempts=4)
    print("ios_privacy_stock_ui=pass mode=system_browser", flush=True)


def smoke(product):
    import plistlib

    with (product / "Info.plist").open("rb") as info:
        identity = plistlib.load(info)
    if (
        identity.get("CFBundleIdentifier"),
        identity.get("CFBundleShortVersionString"),
        identity.get("CFBundleVersion"),
    ) != (APP_ID, "0.6.5", "309"):
        raise SmokeError("bundle_identity")
    executable_name = identity["CFBundleExecutable"]
    if not re.fullmatch(r"[a-zA-Z0-9._-]+", executable_name):
        raise SmokeError("bundle_executable")
    executable = product / executable_name
    platforms = command("bundle_platform", "xcrun", "vtool", "-show-build", str(executable))
    if "IOSSIMULATOR" not in platforms:
        raise SmokeError("bundle_platform")
    command("bundle_arch", "xcrun", "lipo", "-verify_arch", "arm64", str(executable))
    with (product / "main.jsbundle").open("rb") as bundle:
        header = bundle.read(12)
    if header[:8].hex() != "c61fbc03c103191f" or int.from_bytes(header[8:12], "little") != 96:
        raise SmokeError("bundle_hermes")
    command("bundle_signature", "codesign", "--verify", "--strict", str(product))
    print("ios_privacy_executable=verified app=0.6.5_309 arm64=true hermes=96", flush=True)
    udid = device()
    command("install", "xcrun", "simctl", "install", udid, str(product), timeout=105)
    command("launch", "xcrun", "simctl", "launch", udid, APP_ID, timeout=45)
    wait_for("prewallet_privacy_visible", lambda ui: exact_label(ui, "Privacy Policy"))
    command("prewallet_privacy_tap", axe_path(), "tap", "--label", "Privacy Policy", "--udid", udid)
    print("ios_privacy_prewallet_tap=pass app=0.6.5_309", flush=True)

    displayed = wait_for("policy_page_content", has_policy)
    print("ios_privacy_policy_content=pass", flush=True)
    if not exact_observed_url(displayed):
        # Safari collapses its address to a host label until it receives focus.
        for label in ("Address", "Address Bar", "www.bitcointribe.app", "bitcointribe.app"):
            if exact_label(displayed, label):
                command("safari_address_focus", axe_path(), "tap", "--label", label, "--udid", udid)
                break
        displayed = wait_for("policy_full_url", exact_observed_url)
    print("ios_privacy_actual_url=pass allowed_host=bitcointribe.app_or_www path=/privacy-policy", flush=True)


def main():
    os.umask(0o077)
    phase = sys.argv[1]
    if phase == "preflight":
        WORK.mkdir(mode=0o700)
        preflight()
    elif phase == "smoke":
        smoke(Path(sys.argv[2]))
    elif phase == "cleanup" and (WORK / "device").exists():
        udid = device()
        command("shutdown", "xcrun", "simctl", "shutdown", udid, allow_failure=True)
        command("delete_disposable", "xcrun", "simctl", "delete", udid, allow_failure=True)


if __name__ == "__main__":
    try:
        main()
    except SmokeError as error:
        print(f"ios_privacy_smoke=blocked stage={error}", flush=True)
        raise SystemExit(1)
    except Exception as error:
        print(f"ios_privacy_smoke=blocked stage=internal_{type(error).__name__}", flush=True)
        raise SystemExit(1)
