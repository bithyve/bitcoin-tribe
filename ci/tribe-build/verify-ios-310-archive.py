#!/usr/bin/env python3
"""Verify the exact unsigned 310 iPhoneOS archive and its linked RGB symbols."""
import hashlib
from pathlib import Path
import plistlib
import re
import subprocess
import sys


def require(condition, category):
    if not condition:
        raise ValueError(category)


def output(*args):
    return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=25)


def verify(archive, product):
    metadata = plistlib.loads((product / 'Info.plist').read_bytes())
    packaged = tuple(metadata[k] for k in ('CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion'))
    require(packaged == ('com.bithyve.tribe', '0.6.5', '310'), 'app_identity')
    top = plistlib.loads((archive / 'Info.plist').read_bytes())['ApplicationProperties']
    require(tuple(top[k] for k in ('CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion')) == packaged, 'archive_identity')
    require(metadata.get('CFBundleSupportedPlatforms') == ['iPhoneOS'] and metadata.get('DTSDKName') == 'iphoneos26.4', 'platform_sdk')
    require(not (product / 'embedded.mobileprovision').exists(), 'signed_archive')
    binary_name = metadata['CFBundleExecutable']
    require(re.fullmatch(r'[A-Za-z0-9_-]+', binary_name), 'executable_name')
    executable = product / binary_name
    require(output('/usr/bin/xcrun', 'lipo', '-archs', executable).strip() == b'arm64', 'architecture')
    bundle = (product / 'main.jsbundle').read_bytes()
    require(len(bundle) > 12 and bundle.startswith(bytes.fromhex('c61fbc03c103191f60000000')), 'hermes_96')
    require(b'https://bitcointribe.app/privacy-policy/' in bundle, 'privacy_url')
    dwarf = archive / 'dSYMs' / (product.name + '.dSYM') / 'Contents/Resources/DWARF' / binary_name
    by_uuid = lambda binary: re.findall(rb'(?m)^UUID: ([a-fA-F0-9-]{36}) \(arm64\)', output('/usr/bin/xcrun', 'dwarfdump', '--uuid', binary))
    exe_uuid, dwarf_uuid = by_uuid(executable), by_uuid(dwarf)
    require(len(exe_uuid) == 1 and exe_uuid == dwarf_uuid, 'dsym_uuid')
    symbols = output('/usr/bin/xcrun', 'nm', '-a', dwarf)
    names = set(re.findall(rb'(?m)^[0-9a-fA-F]+ T (_uniffi_rgblibuniffi_[A-Za-z0-9_]+)$', symbols))
    required = {
        b'_uniffi_rgblibuniffi_fn_constructor_wallet_new',
        b'_uniffi_rgblibuniffi_fn_method_wallet_backup',
        b'_uniffi_rgblibuniffi_fn_method_wallet_backup_info',
    }
    require(required <= names and len(names) == 120, 'native_ffi_symbols')
    print(f'ios_310_archive_hbc_version=96 privacy_url_exact=true hbc_sha256={hashlib.sha256(bundle).hexdigest()}')
    print(f'ios_310_archive_dsym_uuid_matches=true native_uniffi_defined={len(names)}')


if __name__ == '__main__':
    try:
        verify(Path(sys.argv[1]), Path(sys.argv[2]))
    except ValueError as error:
        category = str(error)
        print(f'ios_310_archive_validation_failed={category if re.fullmatch(r"[a-z_0-9]+", category) else "validation"}', file=sys.stderr)
        raise SystemExit(1)
    except Exception:
        print('ios_310_archive_validation_failed=runtime', file=sys.stderr)
        raise SystemExit(1)
