"""Apply the pinned fmt 11.0.2 workaround for Apple Clang 21 and later."""

import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tempfile


pods = Path(sys.argv[1]).resolve(strict=True)
clang = subprocess.check_output(["xcrun", "clang++", "--version"], text=True)
version = re.match(r"Apple clang version (\d+)\.", clang)
if version is None:
    raise SystemExit("Expected the selected Xcode Apple Clang toolchain.")
if int(version[1]) < 21:
    print("fmt 11.0.2 compatibility patch is unnecessary on this Apple Clang version.")
    sys.exit(0)

header = pods / "fmt/include/fmt/base.h"
if header.resolve(strict=True) != header:
    raise SystemExit("Expected a regular header in this build's CocoaPods sandbox.")
source = header.read_bytes()
expected = "895fd797b2c203e3661cdbeb7ee4f60a637c927be1b4a4728b9aa6400e238d90"
original = b"__apple_build_version__ < 14000029L\n#  define FMT_USE_CONSTEVAL 0"
workaround = (
    b"(__apple_build_version__ < 14000029L || __clang_major__ >= 21)\n"
    b"#  define FMT_USE_CONSTEVAL 0"
)
if source.count(workaround) == 1 and hashlib.sha256(source.replace(workaround, original)).hexdigest() == expected:
    print("fmt 11.0.2 compatibility patch already present.")
    sys.exit(0)
if hashlib.sha256(source).hexdigest() != expected or source.count(original) != 1:
    raise SystemExit("Unexpected fmt 11.0.2 header. Review before applying the Apple Clang compatibility patch.")

with tempfile.NamedTemporaryFile(dir=header.parent, prefix=".fmt-base-", delete=False) as temporary_file:
    pending = Path(temporary_file.name)
    try:
        temporary_file.write(source.replace(original, workaround))
        temporary_file.flush()
        pending.chmod(header.stat().st_mode & 0o777)
        pending.replace(header)
    finally:
        pending.unlink(missing_ok=True)
print("Applied fmt 11.0.2 compatibility patch for Apple Clang 21+.")
