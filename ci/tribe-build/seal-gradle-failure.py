#!/usr/bin/env python3
"""Seal a bounded, scrubbed excerpt of the hosted Android Gradle failure."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
from urllib.parse import quote, quote_plus, urlsplit

from stage import TOOLS, WORK, config


HEAD_BYTES = 32 * 1024
TAIL_BYTES = 96 * 1024
ENV_ASSIGNMENT = re.compile(
    r"""(?m)^[ \t]*(?:export[ \t]+)?[A-Za-z_][A-Za-z0-9_.-]*[ \t]*=[ \t]*("""
    r"""(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\r\n]*))"""
)
GRADLE_CREDENTIAL = re.compile(
    r"^android\.injected\.signing\.(?:store\.file|store\.password|key\.alias|key\.password)=(.+)$", re.M
)
ANSI = re.compile(r"\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]")
PEM = re.compile(r"-----BEGIN [A-Z0-9 ]{1,48}-----.*?(?:-----END [A-Z0-9 ]{1,48}-----|$)", re.S)
URL = re.compile(r"https?://[^\s'\")<>\]]+", re.I)
AUTH = re.compile(
    r"(?im)(\b(?:bearer|basic)[ \t]+)[^\s,;'\"]+|"
    r"\b(?:authorization|x-api-key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|"
    r"api[_-]?key|_authToken|npm[_-]?token|token)[\"']?[ \t]*[:=][ \t]*"
    r"(?:(?:bearer|basic)[ \t]+)?(?:\"[^\"\r\n]*\"|'[^'\r\n]*'|[^\s,;]+)"
)
TOKEN = re.compile(
    r"\b(?:eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}"
    r"|github_pat_[A-Za-z0-9_]+|gh[pours]_[A-Za-z0-9_]+|AIza[A-Za-z0-9_-]{30,}"
    r"|ya29\.[A-Za-z0-9._-]+|xox[baprs]-[A-Za-z0-9-]+|AKIA[A-Z0-9]{16})\b"
)
BLOCK = re.compile(r"(?m)^[ \t]*[A-Za-z0-9+/=_-]{48,}[ \t]*$")
NOISE = re.compile(
    r"^\s*(?:[.=#\s]+\d{1,3}%.*|Welcome to Gradle \S+!?|"
    r"To honour the JVM settings for this build a single-use Daemon process will be forked.*|"
    r"Daemon will be stopped at the end of the build|> Task \S+ (?:UP-TO-DATE|FROM-CACHE|NO-SOURCE))\s*$"
)


def env_values(text):
    for raw in ENV_ASSIGNMENT.findall(text):
        value = raw.strip()
        if len(value) >= 2 and value[0] in "\"'" and value[-1] == value[0]:
            yield value[1:-1]
            if value[0] == '"':
                try:
                    yield json.loads(value)
                except ValueError:
                    pass
        else:
            yield value.split("#", 1)[0].rstrip()
        yield value


def property_values(text):
    for value in GRADLE_CREDENTIAL.findall(text):
        yield value
        if re.fullmatch(r"(?:\\u[0-9a-fA-F]{4})+", value):
            encoded = bytes.fromhex(value.replace("\\u", ""))
            yield encoded.decode("utf-16-be")


def literals(dotenv, properties):
    values = set()
    for value in (*env_values(dotenv), *property_values(properties)):
        if not value:
            continue
        values.add(value)
        values.update(line for line in value.splitlines() if len(line) >= 4)
        values.update((quote(value, safe=""), quote_plus(value, safe=""),
                       json.dumps(value, ensure_ascii=False)[1:-1],
                       json.dumps(value, ensure_ascii=True)[1:-1]))
        if len(value) >= 4:
            values.update((base64.b64encode(value.encode()).decode(),
                           base64.urlsafe_b64encode(value.encode()).decode()))
    return values


def read_windows(file):
    with file.open("rb") as source:
        size = file.stat().st_size
        if size <= HEAD_BYTES + TAIL_BYTES:
            return [source.read(HEAD_BYTES + TAIL_BYTES)], False
        head = source.read(HEAD_BYTES).rsplit(b"\n", 1)
        source.seek(-TAIL_BYTES, os.SEEK_END)
        tail = source.read(TAIL_BYTES).split(b"\n", 1)
    # Ignore incomplete boundary lines so partial credentials are not retained.
    return [head[0] if len(head) > 1 else b"", tail[1] if len(tail) > 1 else b""], True


def safe_url(match):
    try:
        parsed = urlsplit(match[0])
        if parsed.hostname not in {
            "services.gradle.org", "downloads.gradle.org", "repo.maven.apache.org",
            "repo1.maven.org", "dl.google.com", "maven.google.com", "plugins.gradle.org", "github.com",
        }:
            return "[redacted-url]"
        if (parsed.hostname in {"services.gradle.org", "downloads.gradle.org"}
                and re.fullmatch(r"/distributions/gradle-[0-9.]+-(?:bin|all)\.zip", parsed.path)):
            return f"https://{parsed.hostname}{parsed.path}"
        return f"https://{parsed.hostname}/[redacted-path]"
    except ValueError:
        return "[redacted-url]"


def scrub(text, candidates, paths):
    text = ANSI.sub("", text).replace("\r\n", "\n").replace("\r", "\n")
    text = PEM.sub("[redacted-pem]", text)
    text = URL.sub(safe_url, text)
    # Replace complete known values without recursively matching their replacements.
    if candidates:
        options = sorted(candidates, key=lambda s: (-len(s), s))
        pattern = "|".join(re.escape(s) if len(s) >= 4 else rf"(?<!\w){re.escape(s)}(?!\w)" for s in options)
        text = re.sub(pattern, "[redacted-literal]", text)
    text = AUTH.sub("[redacted-credential]", text)
    text = TOKEN.sub("[redacted-token]", text)
    text = BLOCK.sub("[redacted-block]", text)
    for path, label in sorted(paths.items(), key=lambda item: -len(item[0])):
        if path:
            text = text.replace(path, label)
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    lines = (line for line in text.splitlines() if not NOISE.fullmatch(line))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def excerpt(log, env_text, properties_text, paths):
    windows, clipped = read_windows(log)
    candidates = literals(env_text, properties_text)
    pieces = [scrub(data.decode(errors="replace"), candidates, paths) for data in windows]
    text = "\n\n[Middle omitted because the Gradle log exceeded the excerpt limit.]\n\n".join(pieces)
    encoded = (text + "\n").encode()
    limit = HEAD_BYTES + TAIL_BYTES
    if len(encoded) > limit:
        marker = b"\n\n[Sanitized output exceeded the excerpt limit.]\n\n"
        head = encoded[:HEAD_BYTES].rsplit(b"\n", 1)[0]
        tail = encoded[-(TAIL_BYTES - len(marker) - 1):].split(b"\n", 1)[-1]
        encoded = head + marker + tail + b"\n"
        clipped = True
    if clipped:
        print("android_gradle_diagnostic_excerpt=bounded")
    return encoded


def main(app, log):
    config()  # Verifies the existing independently pinned public recipient.
    env = (app / ".env").read_text()
    properties = (WORK / "gradle/gradle.properties").read_text()
    if not tuple(property_values(properties)):
        raise ValueError()
    paths = {str(WORK): "<runner-work>", str(app): "<app-checkout>",
             str(Path.home()): "<runner-home>", str(TOOLS): "<tooling>"}
    report = excerpt(log, env, properties, paths)
    if not report.strip():
        raise ValueError()
    archive_file = WORK / "android-gradle-sanitized.tar"
    entry = tarfile.TarInfo("android-gradle-sanitized.log")
    entry.size = len(report)
    entry.mode = 0o600
    with tarfile.open(archive_file, "x") as archive:
        archive.addfile(entry, io.BytesIO(report))

    ciphertext = Path(os.environ["RUNNER_TEMP"]) / "tribe-310-android-gradle-diagnostic.tar.cms"
    temporary = WORK / "android-gradle-sanitized.cms"
    subprocess.run(["/usr/bin/openssl", "cms", "-encrypt", "-binary", "-aes-256-gcm", "-stream",
                    "-outform", "DER", "-in", str(archive_file), "-out", str(temporary),
                    "-recip", str(TOOLS / "recipient.pem"), "-keyopt", "rsa_padding_mode:oaep",
                    "-keyopt", "rsa_oaep_md:sha256"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
    digest = hashlib.sha256(temporary.read_bytes()).hexdigest()
    temporary.replace(ciphertext)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        output.write("gradle_diagnostic=true\n")
    print(f"android_gradle_diagnostic_ciphertext_sha256={digest}")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        print("android_gradle_diagnostic=unavailable")
        raise SystemExit(1)
