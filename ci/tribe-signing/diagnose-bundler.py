#!/usr/bin/env python3
"""Print only fixed failure classes and a known locked gem's name and version."""
import re
import sys
from pathlib import Path

FAILURES = (
    ("disk_space", r"no space left on device|disk quota exceeded"),
    ("filesystem_permission", r"Bundler::PermissionError|Permission denied|write permissions|not writable|could not write to"),
    ("platform_lock", r"only supports platforms|bundle lock --add-platform|cannot.*platform.*frozen"),
    ("frozen_lock", r"lockfile.*(?:frozen|deployment)|changes.*gemfile.*(?:frozen|deployment)|frozen mode"),
    ("ruby_version", r"requires ruby version|Your Ruby version is|required_ruby_version"),
    ("checksum", r"checksum mismatch|checksum.*does not match|Mismatched checksum|SecurityError"),
    ("native_extension", r"Gem::Ext::BuildError|failed to build gem native extension|mkmf\.log"),
    ("tls", r"certificate verify failed|could not verify the SSL certificate|OpenSSL::SSL::SSLError"),
    ("network", r"Could not (?:reach|fetch|download)|Gem::RemoteFetcher|SocketError|Net::OpenTimeout|connection timed out|HTTP 50[0-9]|Too Many Requests"),
    ("missing_locked_gem", r"Could not find .* in (?:rubygems\.org|locally installed gems)|GemNotFound|no such gem"),
)


def describe(log, lock):
    category = next((kind for kind, pattern in FAILURES if re.search(pattern, log, re.I | re.S)),
                    "unclassified")
    failed = set(re.findall(
        r"An error occurred while installing ([A-Za-z0-9_.-]+) \(([0-9][A-Za-z0-9_.-]*)\)",
        log,
    ))
    specs = set(re.findall(r"^    ([A-Za-z0-9_.-]+) \(([0-9][A-Za-z0-9_.-]*)\)$", lock, re.M))
    return category, sorted(failed & specs)


def main():
    log = Path(sys.argv[1])
    lock = Path(sys.argv[2])
    with log.open("rb") as data:
        data.seek(max(0, log.stat().st_size - 1024 * 1024))
        text = data.read().decode(errors="replace")
    category, gems = describe(text, lock.read_text())
    print("ios_bundler_failure_class=" + category)
    for name, version in gems:
        print(f"ios_bundler_failed_locked_gem={name}@{version}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("ios_bundler_failure_class=classifier_unavailable")
