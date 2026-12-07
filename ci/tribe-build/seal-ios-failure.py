#!/usr/bin/env python3
"""Seal selected, bounded diagnostics from the failed iOS archive/export."""
from collections import Counter
import hashlib
import io
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tarfile

from stage import TOOLS, WORK, config


STAGES = {'archive', 'export'}
SDK_NAMES = ('iphoneos', 'iphonesimulator', 'macosx', 'appletvos', 'appletvsimulator',
             'watchos', 'watchsimulator', 'xros', 'xrsimulator', 'driverkit')
SDK_LINE = re.compile(r'^\s+[^\n]*\s-sdk ([a-z]+)[0-9.]+\s*$', re.M)
ERROR_LINE = re.compile(
    r'(?i)(?:\berror:|\bfatal error\b|\bwarning:|^\s*(?:xcodebuild:|ld:|swiftc:|codesign:|ditto:)|'
    r'^\s*\*\* (?:ARCHIVE|EXPORT|BUILD) FAILED \*\*\s*$|^\s*The following build commands failed:)'
)
MAX_OUTPUT = 32 * 1024
MAX_LINE = 2048


def sdk_counts():
    try:
        result = subprocess.run(['/usr/bin/xcodebuild', '-showsdks'], capture_output=True,
                                text=True, timeout=15, check=True)
    except (OSError, UnicodeError, subprocess.SubprocessError):
        return 'unavailable'
    found = Counter(SDK_LINE.findall(result.stdout))
    return ','.join(f'{name}:{found[name]}' for name in SDK_NAMES)


def report_for(xcode_log, stage, environment, paths, sdks, status):
    # Share the already reviewed literal and token redaction with Android.
    redaction = runpy.run_path(str(TOOLS / 'seal-gradle-failure.py'))
    candidates = redaction['literals'](environment, '')
    windows, clipped = redaction['read_windows'](xcode_log)
    header = f'ios_failure_stage={stage}\nxcodebuild_exit={status}\nios_sdk_counts={sdks}\n'
    output = header.encode()
    seen = set()
    for window in windows:
        clean = redaction['scrub'](window.decode(errors='replace'), candidates, paths)
        for line in clean.splitlines():
            if line in seen or not ERROR_LINE.search(line):
                continue
            encoded = (line.strip() + '\n').encode()
            if len(encoded) > MAX_LINE:
                clipped = True
                continue
            if len(output) + len(encoded) > MAX_OUTPUT - 256:
                clipped = True
                break
            seen.add(line)
            output += encoded
    if not seen:
        output += b'No allowlisted Xcode diagnostic lines survived filtering.\n'
    if clipped:
        output += b'Additional diagnostic lines were omitted at the excerpt bounds.\n'
    return output


def seal(report, openssl, recipient, ciphertext):
    archive_file = WORK / 'ios-diagnostic-sanitized.tar'
    entry = tarfile.TarInfo('ios-xcode-sanitized.log')
    entry.mode = 0o600
    entry.size = len(report)
    with tarfile.open(archive_file, 'x') as archive:
        archive.addfile(entry, io.BytesIO(report))
    partial = WORK / 'ios-diagnostic-sanitized.cms'
    subprocess.run([str(openssl), 'cms', '-encrypt', '-binary', '-aes-256-gcm', '-stream',
                    '-outform', 'DER', '-in', str(archive_file), '-out', str(partial),
                    '-recip', str(recipient), '-keyopt', 'rsa_padding_mode:oaep',
                    '-keyopt', 'rsa_oaep_md:sha256'], stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=True)
    digest = hashlib.sha256(partial.read_bytes()).hexdigest()
    partial.replace(ciphertext)
    return digest


def main(app, stage, openssl, status):
    if stage not in STAGES or not 1 <= status <= 255:
        raise ValueError()
    config()  # Checks the pinned public recipient before any use.
    environment = (app / '.env').read_text()
    team = os.environ.get('APPLE_TEAM_ID', '')
    environment += f'\nAPPLE_TEAM_ID={team}\n'
    paths = {str(WORK): '<runner-work>', str(app): '<app-checkout>',
             str(Path.home()): '<runner-home>', str(TOOLS): '<tooling>'}
    sdks = sdk_counts()
    report = report_for(WORK / f'ios-{stage}.log', stage, environment, paths, sdks, status)
    ciphertext = Path(os.environ['RUNNER_TEMP']) / 'tribe-310-ios-xcode-diagnostic.tar.cms'
    digest = seal(report, openssl, TOOLS / 'recipient.pem', ciphertext)
    with Path(os.environ['GITHUB_OUTPUT']).open('a') as output:
        output.write('ios_xcode_diagnostic=true\n')
    print(f'ios_xcode_failure_stage={stage} xcodebuild_exit={status} ios_sdk_counts={sdks}')
    print(f'ios_xcode_diagnostic_ciphertext_sha256={digest}')


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main(Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]), int(sys.argv[4]))
    except Exception:
        print('ios_xcode_diagnostic=unavailable')
        raise SystemExit(1)
