"""Verify that the existing wildlife source matches the protected Git baseline."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

BASELINE = "9153ddd65124a3eb89b5aef07f2f9b372bdea9e9"
WORKSPACE = Path(__file__).resolve().parent.parent
BOUNDARIES = ("cartoon_studio/", "legacy_animal_module/")


def git_paths(*args: str) -> set[str]:
    result = subprocess.run(
        ["git", "-C", str(WORKSPACE), *args],
        capture_output=True,
        check=True,
        timeout=30,
    )
    return {
        entry.decode("utf-8", "surrogateescape") for entry in result.stdout.split(b"\0") if entry
    }


def main() -> int:
    try:
        changed = git_paths("diff", "--no-ext-diff", "--name-only", "-z", BASELINE, "--")
        added = git_paths("ls-files", "--others", "--exclude-standard", "-z")
        unexpected = {
            path
            for path in changed | added
            if not path.startswith(BOUNDARIES) and path != "README_CARTOON_STUDIO.md"
        }
    except (OSError, subprocess.SubprocessError):
        print("Could not check the wildlife baseline in this Git checkout.", file=sys.stderr)
        return 1
    if unexpected:
        print(
            "Changes outside the Cartoon Studio boundary:\n" + "\n".join(sorted(unexpected)),
            file=sys.stderr,
        )
        return 1
    print(
        "Verified: the pre-cartoon wildlife source and dependencies match their protected baseline."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
