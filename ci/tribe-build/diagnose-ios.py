#!/usr/bin/env python3
"""Emit only allowlisted classes for a runner-local iOS failure log."""
import argparse
from pathlib import Path
import re


COMMON = {
    "disk_space": r"no space left on device|could not allocate disk space",
    "network": r"could not resolve host|failed to connect|connection timed out|tls handshake|network is unreachable|operation timed out",
}
BUNDLER = {
    "ruby_version": r"your ruby version is|bundlerversionmismatch|rubyversionmismatch|requires ruby version",
    "gem_lock": r"frozen mode|deployment mode|lockfile.*(?:must|needs? to) be updated|current platform.*not support",
    "gem_native_extension": r"failed to build gem native extension|failed to build native extension",
    "gem_missing": r"gemnotfound|could not find gem|cannot find the gem",
    **COMMON,
}
PODS = {
    "pod_lock_changes": r"there were changes to the lockfile in deployment mode",
    "podfile_changes": r"there were changes to the podfile in deployment mode",
    "pod_version_conflict": r"could not find compatible versions for pod|in snapshot \(podfile\.lock\)",
    "node_autolink": r"cannot find module|require\.resolve|react-native config.*(?:failed|exited)|use_native_modules!.*(?:failed|requires)",
    "missing_native_sdk": r"rgb_libffi\.xcframework.*(?:missing|not found|no such file)|no such file or directory.*rgb_libffi\.xcframework",
    "pod_specification": r"unable to find a specification|no podspec found|invalid podspec",
    "podfile_invalid": r"invalid [`']podfile[`'] file",
    **COMMON,
    "pod_dependency_download": r"error installing|error downloading|failed to download|cdn: trunk url couldn't be downloaded",
}
XCODE = {
    "ios_device_platform": r"ios \d+(?:\.\d+)+ is not installed|unable to find a destination matching the provided destination specifier",
    "signing": r"requires a provisioning profile|no profiles for .* were found|no signing certificate|code.?sign.*(?:failed|error)|doesn't include signing certificate|provisioning profile.*doesn't match",
    "fmt_consteval": r"(?:call to consteval function|immediate function).*basic_format_string|format-inl\.h.*error.*consteval",
    "native_link": r"undefined symbols for architecture|symbol\(s\) not found|linker command failed|building for .* but linking in|library not found for",
    "native_module": r"error: no such module|could not build module|module map file .* (?:missing|not found)|xcframework.*(?:missing|not found)",
    "xcode_script": r"command phasescriptexecution failed|phasescriptexecution.*nonzero exit code",
    "xcode_compiler": r"error: .*swift|command swiftcompile failed|command compilec failed",
    **COMMON,
}
STAGES = {
    "cocoapods_bundle": BUNDLER,
    "cocoapods_version": BUNDLER,
    "cocoapods_deployment": PODS,
    "archive": XCODE,
    "export": XCODE,
}
LOCK_KEYS = (
    "PODS", "DEPENDENCIES", "SPEC REPOS", "EXTERNAL SOURCES", "CHECKOUT OPTIONS",
    "SPEC CHECKSUMS", "PODFILE CHECKSUM", "COCOAPODS",
)
ANSI = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]")


def classify(path, stage):
    patterns = {kind: re.compile(pattern, re.IGNORECASE) for kind, pattern in STAGES[stage].items()}
    found, lock_keys = set(), set()
    parsing_lock_diff = False
    try:
        with path.open(encoding="utf-8", errors="replace") as log:
            for line in iter(lambda: log.readline(64 * 1024), ""):
                line = ANSI.sub("", line)
                found.update(kind for kind, pattern in patterns.items() if kind not in found and pattern.search(line))
                if stage == "cocoapods_deployment" and "pod_lock_changes" in found:
                    parsing_lock_diff = parsing_lock_diff or "lockfile in deployment mode" in line.lower()
                    if parsing_lock_diff:
                        key = line.strip().partition(":")[0]
                        if key in LOCK_KEYS:
                            lock_keys.add(key)
    except OSError:
        return "log_unavailable", ()
    return next((kind for kind in patterns if kind in found), "unclassified"), tuple(
        key.lower().replace(" ", "_") for key in LOCK_KEYS if key in lock_keys
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=STAGES)
    parser.add_argument("log", type=Path)
    args = parser.parse_args()
    failure, lock_keys = classify(args.log, args.stage)
    print(f"ios_failed_stage={args.stage} ios_failure_class={failure}")
    if lock_keys:
        print("ios_cocoapods_lock_keys=" + ",".join(lock_keys))


if __name__ == "__main__":
    main()
