#!/usr/bin/env python3
"""Stage and verify the private, ABI-tested Bitcoin Tribe native inputs."""
import argparse
import contextlib
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request


CHUNK_LIMIT = 90 * 1024 * 1024
MANIFEST_LIMIT = 1024 * 1024
BLOCK = 1024 * 1024
REPO = "https://raw.githubusercontent.com/bithyve/bitcoin-tribe-envs"
AAR = "android/rgb-lib-android.aar"
POM = "android/rgb-lib-android.pom"
SWIFT = "ios/RgbLib.swift"
FRAMEWORK = "ios/rgb_libFFI.xcframework"


class Rejected(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Rejected(message)


def pin(value, length=64):
    require(isinstance(value, str) and re.fullmatch(r"[0-9a-f]{" + str(length) + r"}", value),
            "invalid pinned hash or revision")
    return value


def relative_path(text):
    parts = text.split("/")
    require(all(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", part) for part in parts),
            "unsupported archive or repository path")
    return PurePosixPath(*parts)


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode() + b"\n"


def hash_file(path):
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as source:
        for data in iter(lambda: source.read(BLOCK), b""):
            digest.update(data)
            size += len(data)
    return digest.hexdigest(), size


def file_records(aar=None, pom=None, swift=None, framework=None):
    records = {}
    for name, path in ((AAR, aar), (POM, pom), (SWIFT, swift)):
        if path is not None:
            require(path.is_file() and not path.is_symlink(), "native input must be a regular file")
            records[name] = path
    if framework is not None:
        require(framework.is_dir() and not framework.is_symlink(), "invalid XCFramework root")
        for current, directories, files in os.walk(framework):
            for name in directories + files:
                path = Path(current) / name
                require(not path.is_symlink(), "symbolic links are not accepted in the XCFramework")
                if name in files:
                    relative = path.relative_to(framework).as_posix()
                    relative_path(relative)
                    require(path.is_file(), "XCFramework children must be regular files")
                    records[f"{FRAMEWORK}/{relative}"] = path
        require(f"{FRAMEWORK}/Info.plist" in records, "XCFramework Info.plist is required")
    return records


def describe(records):
    return {name: hash_file(path) for name, path in sorted(records.items())}


def provenance(description):
    inputs = {}
    for label, name in (("aar", AAR), ("pom", POM), ("swift", SWIFT)):
        if name in description:
            inputs[label] = description[name][0]
    if SWIFT in description:
        files = {name: checksum for name, checksum in description.items()
                 if name.startswith(FRAMEWORK + "/")}
        inputs["framework"] = hashlib.sha256(encode(files)).hexdigest()
    return inputs


def native_records(args):
    return file_records(args.aar, args.pom, args.swift, args.xcframework)


def count_positive(value):
    return type(value) is int and value > 0


def part_name(platform, index):
    return f"{platform}.part.{index:04d}"


@contextlib.contextmanager
def stage_for(destination):
    require(not destination.exists() and not destination.is_symlink(), "output already exists")
    require(destination.parent.is_dir(), "output parent directory must exist")
    with tempfile.TemporaryDirectory(prefix=".tribe-native.", dir=destination.parent) as work:
        scratch = Path(work)
        stage = scratch / "payload"
        stage.mkdir()
        yield scratch, stage
        require(not destination.exists() and not destination.is_symlink(), "output already exists")
        stage.rename(destination)


def build_archive(path, records, description):
    with path.open("xb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as stream:
        with tarfile.open(fileobj=stream, mode="w|", format=tarfile.USTAR_FORMAT) as archive:
            for name, source in sorted(records.items()):
                entry = tarfile.TarInfo(name)
                entry.size = description[name][1]
                entry.mode = 0o644
                with source.open("rb") as data:
                    archive.addfile(entry, data)


def partition(archive, output, platform, size_limit):
    result = []
    with archive.open("rb") as stream:
        while first := stream.read(min(BLOCK, size_limit)):
            name = part_name(platform, len(result) + 1)
            part = output / name
            with part.open("xb") as destination:
                destination.write(first)
                remaining = size_limit - len(first)
                while remaining and (data := stream.read(min(BLOCK, remaining))):
                    destination.write(data)
                    remaining -= len(data)
            digest, size = hash_file(part)
            result.append({"name": name, "sha256": digest, "bytes": size})
    return result


def pack(args):
    app, sdk = pin(args.app_sha, 40), pin(args.sdk_sha, 40)
    require(0 < args.chunk_bytes <= CHUNK_LIMIT, "chunk size exceeds the 90 MiB policy")
    records = native_records(args)
    expected = {name: pin(getattr(args, name + "_sha256"))
                for name in ("aar", "pom", "swift", "framework")}
    description = describe(records)
    require(provenance(description) == expected, "native input differs from a pinned ABI artifact")
    manifest = {"version": 1, "app_commit": app, "sdk_commit": sdk, "inputs": expected, "platforms": {}}
    with stage_for(args.out) as (scratch, output):
        for platform in ("android", "ios"):
            files = {name: path for name, path in records.items() if name.startswith(platform + "/")}
            archive = scratch / f"{platform}.tgz"
            build_archive(archive, files, description)
            manifest["platforms"][platform] = {
                "files": len(files),
                "expanded_bytes": sum(description[name][1] for name in files),
                "parts": partition(archive, output, platform, args.chunk_bytes),
            }
        require(provenance(describe(records)) == expected, "native input changed during staging")
        data = encode(manifest)
        require(len(data) <= MANIFEST_LIMIT, "manifest exceeds size limit")
        (output / "manifest.json").write_bytes(data)
    print("manifest_sha256=" + hashlib.sha256(data).hexdigest())


class RejectRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, msg, headers, new_url):
        raise Rejected("private repository attempted a redirect")


def available_files(args):
    if args.command == "unpack":
        return lambda name: (args.bundle_dir / name).open("rb")
    commit = pin(args.env_commit, 40)
    prefix = relative_path(args.prefix)
    require(len(prefix.parts) >= 2 and prefix.parts[0] == "native-sdk",
            "prefix must be below native-sdk/")
    token = os.environ.get("TRIBE_ENV_REPO_TOKEN", "")
    require(bool(token) and not any(ch.isspace() for ch in token), "CI repository token is missing or malformed")
    opener = urllib.request.build_opener(RejectRedirect())
    def open_file(name):
        request = urllib.request.Request(f"{REPO}/{commit}/{prefix}/{name}",
                                         headers={"Authorization": f"Bearer {token}"})
        return opener.open(request, timeout=60)
    return open_file


def check_manifest(args, available):
    app, sdk = pin(args.app_sha, 40), pin(args.sdk_sha, 40)
    expected = pin(args.manifest_sha256)
    with available("manifest.json") as source:
        raw = source.read(MANIFEST_LIMIT + 1)
    require(len(raw) <= MANIFEST_LIMIT, "manifest exceeds size limit")
    require(hashlib.sha256(raw).hexdigest() == expected, "manifest SHA256 mismatch")
    data = json.loads(raw)
    require(data["version"] == 1 and data["app_commit"] == app and data["sdk_commit"] == sdk,
            "manifest version, app revision, or SDK revision mismatch")
    labels = ("aar", "pom") if args.platform == "android" else ("swift", "framework")
    inputs = {name: pin(data["inputs"][name]) for name in labels}
    spec = data["platforms"][args.platform]
    require(count_positive(spec["files"]) and count_positive(spec["expanded_bytes"]) and spec["parts"],
            "manifest has an empty payload")
    for index, part in enumerate(spec["parts"], 1):
        require(part["name"] == part_name(args.platform, index), "unexpected chunk order or filename")
        require(count_positive(part["bytes"]) and part["bytes"] <= CHUNK_LIMIT, "invalid chunk size")
        pin(part["sha256"])
    return inputs, spec


def join(available, parts, archive):
    with archive.open("xb") as output:
        for spec in parts:
            digest = hashlib.sha256()
            remaining = spec["bytes"]
            with available(spec["name"]) as source:
                while remaining and (data := source.read(min(BLOCK, remaining))):
                    digest.update(data)
                    output.write(data)
                    remaining -= len(data)
                require(not remaining and not source.read(1), "chunk size mismatch")
            require(digest.hexdigest() == spec["sha256"], "chunk SHA256 mismatch")


def unpack_archive(archive, output, platform, spec):
    remaining_files = spec["files"]
    remaining_bytes = spec["expanded_bytes"]
    seen = set()
    with tarfile.open(archive, "r|gz") as bundle:
        for entry in bundle:
            path = relative_path(entry.name)
            name = path.as_posix()
            if platform == "android":
                allowed = name in {AAR, POM}
            else:
                allowed = name == SWIFT or name.startswith(FRAMEWORK + "/")
            folded = name.casefold()
            require(allowed and folded not in seen and entry.type == tarfile.REGTYPE and entry.sparse is None
                    and remaining_files > 0 and 0 <= entry.size <= remaining_bytes,
                    "unsafe, unexpected, duplicate, or oversized archive file")
            seen.add(folded)
            destination = output / path
            destination.parent.mkdir(exist_ok=True, parents=True)
            with bundle.extractfile(entry) as data, destination.open("xb") as target:
                shutil.copyfileobj(data, target, BLOCK)
            require(destination.stat().st_size == entry.size, "truncated archive file")
            remaining_files -= 1
            remaining_bytes -= entry.size
    require(remaining_files == remaining_bytes == 0, "archive size or file count mismatch")


def unpack(args):
    available = available_files(args)
    inputs, spec = check_manifest(args, available)
    with stage_for(args.out) as (scratch, output):
        archive = scratch / "payload.tgz"
        join(available, spec["parts"], archive)
        unpack_archive(archive, output, args.platform, spec)
        if args.platform == "android":
            records = file_records(aar=output / AAR, pom=output / POM)
        else:
            records = file_records(swift=output / SWIFT, framework=output / FRAMEWORK)
        require(provenance(describe(records)) == inputs, "extracted native artifact SHA256 mismatch")
    print(f"verified_platform={args.platform} chunks={len(spec['parts'])} app_commit={args.app_sha} sdk_commit={args.sdk_sha}")


def add_native_inputs(parser):
    for name in ("aar", "pom", "swift", "xcframework"):
        parser.add_argument("--" + name, type=Path, required=True)


def add_binding(parser):
    parser.add_argument("--app-sha", required=True)
    parser.add_argument("--sdk-sha", required=True)
    parser.add_argument("--out", type=Path, required=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    fingerprint = commands.add_parser("fingerprint")
    add_native_inputs(fingerprint)
    packaging = commands.add_parser("pack")
    add_native_inputs(packaging)
    add_binding(packaging)
    for name in ("aar", "pom", "swift", "framework"):
        packaging.add_argument(f"--{name}-sha256", required=True)
    packaging.add_argument("--chunk-bytes", type=int, default=CHUNK_LIMIT)
    for name in ("unpack", "fetch"):
        source = commands.add_parser(name)
        add_binding(source)
        source.add_argument("--manifest-sha256", required=True)
        source.add_argument("--platform", choices=("android", "ios"), required=True)
        if name == "fetch":
            source.add_argument("--env-commit", required=True)
            source.add_argument("--prefix", required=True)
        else:
            source.add_argument("--bundle-dir", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.command == "fingerprint":
            print(encode(provenance(describe(native_records(args)))).decode(), end="")
        elif args.command == "pack":
            pack(args)
        else:
            unpack(args)
    except Rejected as exc:
        print(f"native payload rejected: {exc}", file=sys.stderr)
        return 1
    except urllib.error.HTTPError as exc:
        print(f"native payload rejected: private repository HTTP {exc.code}", file=sys.stderr)
        return 1
    except urllib.error.URLError:
        print("native payload rejected: private repository request failed", file=sys.stderr)
        return 1
    except (OSError, TypeError, KeyError, ValueError, AttributeError, tarfile.TarError):
        print("native payload rejected: invalid or unavailable file", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
