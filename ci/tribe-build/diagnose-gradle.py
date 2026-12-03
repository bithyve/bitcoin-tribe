#!/usr/bin/env python3
"""Print only validated failed tasks and a fixed Gradle failure category."""
from pathlib import Path
import re
import sys


TAIL_LIMIT = 2 * 1024 * 1024
SEGMENT = r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}"
LEAF = r"[A-Za-z0-9_][A-Za-z0-9_-]{0,95}"
ABI = r"(?:\[(?:arm64-v8a|armeabi-v7a|x86|x86_64)\])?"
TASK = rf"(?P<task>(?::{SEGMENT}){{0,8}}:{LEAF}{ABI})"
SUMMARY_TASK = re.compile(rf"^\s*Execution failed for task '{TASK}'\.\s*$", re.M)
STATUS_TASK = re.compile(rf"^\s*> Task {TASK} FAILED\s*$", re.M)
ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")

ERROR_CLASSES = (
    ("gradle_wrapper_network", r"(?:org\.gradle\.wrapper|Could not install Gradle distribution)[\s\S]{0,4000}(?:UnknownHostException|ConnectException|SSLHandshakeException|Read timed out)|(?:UnknownHostException|ConnectException|SSLHandshakeException|Read timed out)[\s\S]{0,4000}org\.gradle\.wrapper"),
    ("gradle_wrapper_distribution", r"Could not install Gradle distribution|Gradle distribution checksum verification failed|Could not find or load main class org\.gradle\.wrapper\.GradleWrapperMain|gradle-wrapper\.jar.*(?:not found|No such file)"),
    ("gradle_launcher", r"Unknown command-line option[^\n]*--no-daemon|Cannot run Gradle without a daemon|Unable to start (?:the daemon process|Gradle)|Could not create the Java Virtual Machine|Could not start the daemon|Gradle could not start your build"),
    ("ndk", r"\[CXX11(?:01|02|04)\]|NDK.*(?:source\.properties|not installed|does not match|side by side|required|missing)|No version of NDK"),
    ("signing", r"Keystore.*(?:not found|incorrect|invalid|password)|Cannot recover key|Failed to read key|No key with alias|Failed to sign"),
    ("codegen", r"(?:codegen|generated/source/codegen).*(?:not found|does not exist|not an existing directory|failed to generate)|Failed to generate.*(?:schema|codegen)|Cannot find module ['\"]@react-native/codegen"),
    ("metro", r"Unable to resolve module|Metro has encountered an error|Metro encountered an error|Bundling failed|React Native bundle command failed"),
    ("cmake_path", r"CMake Error|Could not find (?:a package configuration file|CMake)|CMAKE_MAKE_PROGRAM is not set|No CMAKE_[A-Z_]+_COMPILER|ninja: (?:error|fatal)|prefab.*(?:not found|failed|error)"),
    ("dependency_resolution", r"Could not resolve (?:all|any|project|dependency)|Could not find [^\s]+:[^\s]+|Could not download|No matching variant|Could not (?:GET|HEAD)|Could not parse (?:the )?POM|Production RGB AAR did not resolve|project must be the root tag"),
    ("disk_space", r"No space left on device|Disk quota exceeded"),
    ("gradle_environment", r"Gradle build daemon disappeared|Could not start the daemon|Unsupported class file major version|UnsupportedClassVersionError|Gradle requires Java|Java heap space|OutOfMemoryError|Could not find or load main class org\.gradle"),
)

TASK_CLASSES = (
    ("signing", r":(?:validateSigning|sign)[A-Z]"),
    ("codegen", r":\w*Codegen(?:Schema|Artifacts)|:generateAutolinking"),
    ("metro", r":(?:createBundle|bundle)[A-Z]\w*JsAndAssets"),
    ("cmake_path", r":(?:configureCMake|buildCMake|externalNativeBuild|configureNdkBuild)"),
    ("dependency_resolution", r":verifyPrivateRgb$"),
)


def tasks_and_category(log):
    cleaned = ANSI.sub("", log)
    # "What went wrong" carries Gradle's failure details. Use the tail only if
    # Gradle stopped before writing a failure summary, such as during startup.
    summary = re.split(r"^\s*\* What went wrong:\s*$", cleaned, flags=re.M)
    task_matches = list(SUMMARY_TASK.finditer(cleaned)) + list(STATUS_TASK.finditer(cleaned))
    tasks = tuple(dict.fromkeys(match["task"] for match in task_matches))[:4]
    details = "\n".join(re.split(r"^\s*\* (?:Try|Exception is|Get more help):.*$", block,
                                 maxsplit=1, flags=re.M)[0] for block in summary[1:])
    if not details:
        details = cleaned
    category = next((kind for kind, pattern in ERROR_CLASSES if re.search(pattern, details, re.I)),
                    None)
    if category is None:
        category = next((kind for kind, pattern in TASK_CLASSES if any(re.search(pattern, task)
                                                                     for task in tasks)),
                        "unclassified")
    return tasks, category


def main():
    log = Path(sys.argv[1])
    with log.open("rb") as source:
        source.seek(max(0, log.stat().st_size - TAIL_LIMIT))
        tasks, category = tasks_and_category(source.read().decode(errors="replace"))
    for task in tasks or ("unavailable",):
        print(f"android_gradle_failed_task={task}")
    print(f"android_gradle_failure_class={category}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("android_gradle_failed_task=unavailable")
        print("android_gradle_failure_class=diagnostic_unavailable")
