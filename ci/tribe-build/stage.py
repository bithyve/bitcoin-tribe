#!/usr/bin/env python3
"""Stage pinned production inputs and seal verified build output."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
from urllib.request import Request, build_opener
import xml.etree.ElementTree as ET

from transport import REPO, RejectRedirect, hash_file, pin, relative_path


TOOLS = Path(__file__).resolve().parent
WORK = Path(os.environ["RUNNER_TEMP"]) / "tribe-release-work"


def require(condition):
    if not condition:
        raise ValueError("release check failed")


def config():
    value = json.loads((TOOLS / "pins.json").read_text())
    for name, content in value.items():
        if name.endswith("_commit"):
            pin(content, 40)
        if name.endswith("_sha256"):
            pin(content)
    require(value["build_number"] == 309)
    prefix = relative_path(value["native_prefix"])
    require(prefix.parts[0] == "native-sdk" and len(prefix.parts) > 1)
    require(hash_file(TOOLS / "recipient.pem")[0] == value["recipient_sha256"])
    return value


def verify_source(app):
    value = config()
    result = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=app, text=True).strip()
    require(result == value["app_commit"])
    return value


def dependencies(app):
    subprocess.run(["yarn", "install", "--frozen-lockfile", "--ignore-scripts", "--non-interactive"],
                   cwd=app, check=True)
    subprocess.run([str(app / "node_modules/.bin/patch-package"), "--error-on-fail"],
                   cwd=app, check=True)
    manifest = app / "package.json"
    lock = app / "yarn.lock"
    original_manifest, original_lock = manifest.read_bytes(), lock.read_bytes()
    nodeify = app / "node_modules/.bin/rn-nodeify"
    subprocess.run([str(nodeify), "--install", "buffer,events,process,stream,inherits,path,assert,crypto,constants",
                    "--hack", "--yarn"], cwd=app, check=True)
    require(lock.read_bytes() == original_lock)
    before, after = (json.loads(data) for data in (original_manifest, manifest.read_bytes()))
    for field in ("react-native", "browser"):
        before.pop(field, None)
        after.pop(field, None)
    require(before == after)
    manifest.write_bytes(original_manifest)
    subprocess.run(["git", "diff", "--exit-code", "--quiet"], cwd=app, check=True)
    sdk = app / "node_modules/orbis1-sdk-rn"
    require(json.loads((sdk / "package.json").read_text())["version"] == "0.2.7")


def inputs(app, platform):
    value = verify_source(app)
    WORK.mkdir(exist_ok=True, mode=0o700)
    token = os.environ["TRIBE_ENV_REPO_TOKEN"]
    require(token and not any(char.isspace() for char in token))
    request = Request(f"{REPO}/{value['config_env_commit']}/.env.app",
                      headers={"Authorization": f"Bearer {token}"})
    with build_opener(RejectRedirect()).open(request, timeout=40) as response:
        env_data = response.read(1024 * 1024 + 1)
    require(0 < len(env_data) <= 1024 * 1024)
    require(hashlib.sha256(env_data).hexdigest() == value["config_env_sha256"])
    with (app / ".env").open("xb") as env_file:
        env_file.write(env_data)

    output = WORK / "native"
    subprocess.run([sys.executable, str(TOOLS / "transport.py"), "fetch",
                    "--env-commit", value["native_env_commit"], "--prefix", value["native_prefix"],
                    "--manifest-sha256", value["native_manifest_sha256"], "--platform", platform,
                    "--app-sha", value["native_artifact_app_commit"],
                    "--sdk-sha", value["sdk_commit"],
                    "--out", str(output)], check=True)
    if platform == "android":
        project = output / "android"
        version = "0.3.0-beta.4-stable0111-qa"
        maven = WORK / "maven" / "local/tribe/qa/rgb-lib-android" / version
        maven.mkdir(parents=True)
        pom = ET.parse(project / "rgb-lib-android.pom").getroot()
        uri = "{http://maven.apache.org/POM/4.0.0}"
        require([pom.findtext(uri + name) for name in ("groupId", "artifactId", "version")] ==
                ["local.tribe.qa", "rgb-lib-android", version])
        for ext in ("aar", "pom"):
            shutil.copyfile(project / f"rgb-lib-android.{ext}", maven / f"rgb-lib-android-{version}.{ext}")
    elif platform == "ios":
        ios = app / "node_modules/orbis1-sdk-rn/ios"
        framework = ios / "rgb_libFFI.xcframework"
        require(ios.is_dir() and not ios.is_symlink() and not framework.is_symlink())
        if framework.exists():
            require(framework.is_dir())
            shutil.rmtree(framework)
        shutil.copytree(output / "ios/rgb_libFFI.xcframework", framework)
        shutil.copyfile(output / "ios/RgbLib.swift", ios / "RgbLib.swift")
    else:
        raise ValueError("unknown platform")


def java_property(value):
    # Java Properties reads ISO-8859-1 and uses UTF-16 escapes for other characters.
    code_units = value.encode("utf-16-be")
    return "".join("\\u" + code_units[i:i+2].hex() for i in range(0, len(code_units), 2))


def android_credentials():
    props = Path(os.environ["GRADLE_USER_HOME"])
    props.mkdir(mode=0o700)
    key = WORK / "upload.jks"
    key.write_bytes(base64.b64decode("".join(os.environ["TRIBE_ANDROID_KEY"].split()), validate=True))
    require(key.stat().st_size > 0)
    signing = {
        "store.file": str(key),
        "store.password": os.environ["TRIBE_ANDROID_STORE_PASSWORD"],
        "key.alias": os.environ["TRIBE_ANDROID_KEY_ALIAS"],
        "key.password": os.environ["TRIBE_ANDROID_KEY_PASSWORD"],
    }
    require(all(signing.values()))
    with (props / "gradle.properties").open("x") as output:
        for field, value in signing.items():
            output.write(f"android.injected.signing.{field}={java_property(value)}\n")

    apk_credentials = WORK / "android-apk-signing"
    apk_credentials.mkdir(mode=0o700)
    for name in ("store.password", "key.alias", "key.password"):
        with (apk_credentials / name).open("x", encoding="utf-8") as output:
            output.write(signing[name])


def seal(platform, binary, openssl, *, source_aab_sha256=None):
    value = config()
    build = value["build_number"]
    names = {
        "android": f"tribe-{build}.aab",
        "android-apk": f"tribe-{build}-arm64.apk",
        "android-devdebug": f"tribe-{build}-devdebug-arm64.apk",
        "ios": f"tribe-{build}.ipa",
    }
    require(platform in names and binary.is_file())
    is_apk = platform == "android-apk"
    require(is_apk == (source_aab_sha256 is not None))
    name = names[platform]
    digest, size = hash_file(binary)
    details = {
        "platform": platform, "name": name, "size": size, "sha256": digest,
        "app_commit": value["app_commit"], "sdk_commit": value["sdk_commit"],
        "native_manifest_sha256": value["native_manifest_sha256"],
        "native_artifact_app_commit": value["native_artifact_app_commit"],
        "package": "com.bithyve.tribe", "version": "0.6.5", "build": build,
    }
    if is_apk:
        pin(source_aab_sha256)
        details.update(abi="arm64-v8a", aab_sha256=source_aab_sha256,
                       signer_sha256=value["android_upload_cert_sha256"])
    if platform == "android-devdebug":
        details.update(package="com.bithyve.tribe.dev", abi="arm64-v8a",
                       signer_sha256=value["android_debug_cert_sha256"])
    suffix = "-android-apk" if is_apk else ""
    attestation = WORK / f"artifact{suffix}.json"
    attestation.write_text(json.dumps(details, sort_keys=True) + "\n")
    plain = WORK / f"sealed-input{suffix}.tar"
    with tarfile.open(plain, "x") as archive:
        archive.add(binary, arcname=name, recursive=False)
        archive.add(attestation, arcname="artifact.json", recursive=False)
    out = Path(os.environ["RUNNER_TEMP"]) / f"tribe-{build}-{platform}.tar.cms"
    subprocess.run([openssl, "cms", "-encrypt", "-binary", "-aes-256-gcm", "-stream", "-outform", "DER",
                    "-in", str(plain), "-out", str(out), "-recip", str(TOOLS / "recipient.pem"),
                    "-keyopt", "rsa_padding_mode:oaep", "-keyopt", "rsa_oaep_md:sha256"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    require(out.stat().st_size > 0)
    print(f"sealed_platform={platform} ciphertext_sha256={hash_file(out)[0]}")


def configured_value(name):
    require(name in {"app_commit", "android_upload_cert_sha256", "android_rgb_elf_sha256"})
    print(config()[name])


def main(args):
    stage = args[0]
    if stage == "verify-source":
        verify_source(Path(args[1]).resolve())
    elif stage == "dependencies":
        dependencies(Path(args[1]).resolve())
    elif stage == "inputs":
        inputs(Path(args[1]).resolve(), args[2])
    elif stage == "android-credentials":
        android_credentials()
    elif stage == "config-value":
        configured_value(args[1])
    elif stage == "seal":
        seal(args[1], Path(args[2]).resolve(), args[3])
    else:
        raise ValueError("unknown stage")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main(sys.argv[1:])
    except Exception:
        print("Tribe release stage failed", file=sys.stderr)
        raise SystemExit(1)
