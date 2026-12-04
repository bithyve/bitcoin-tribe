#!/usr/bin/env python3
"""Verify the exact unsigned iOS archive without rendering app data."""
import hashlib
from pathlib import Path
import plistlib
import re
import sys


def verify(product, build):
    metadata = plistlib.loads((product / 'Info.plist').read_bytes())
    if (metadata['CFBundleIdentifier'], metadata['CFBundleShortVersionString'], metadata['CFBundleVersion']) != (
        'com.bithyve.tribe', '0.6.5', '309',
    ):
        raise ValueError
    executable = metadata['CFBundleExecutable']
    if not re.fullmatch(r'[A-Za-z0-9_.-]+', executable) or executable in {'.', '..'}:
        raise ValueError
    bundle = (product / 'main.jsbundle').read_bytes()
    if len(bundle) <= 12 or bundle[:8].hex() != 'c61fbc03c103191f' or int.from_bytes(bundle[8:12], 'little') != 96:
        raise ValueError
    stem = Path(executable).name
    maps = list(build.rglob(f'{stem}-LinkMap-normal-arm64.txt'))
    if len(maps) != 1:
        raise ValueError
    with maps[0].open(encoding='utf-8', errors='replace') as link_map:
        first = next(link_map).strip()
        if not first.startswith('# Path: ') or not first.endswith(f'.app/{stem}'):
            raise ValueError
        native_members = 0
        for line in link_map:
            if line.startswith('# Sections:'):
                break
            if re.match(r'^\[\s*\d+\]', line) and re.search(r'/(?:rgb_libffi\.framework/rgb_libffi|(?:lib)?rgb_libffi\.a)\(', line, re.I):
                native_members += 1
    if not native_members:
        raise ValueError
    print(f'ios_archive_hbc_version=96 hbc_sha256={hashlib.sha256(bundle).hexdigest()}')
    print(f'ios_archive_native_sdk_static_link_members={native_members}')


if __name__ == '__main__':
    try:
        verify(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        print('ios_archive_metadata_validation_failed=true', file=sys.stderr)
        raise SystemExit(1)
