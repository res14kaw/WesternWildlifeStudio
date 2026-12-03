"""Back up only an unchanged, successfully audited source snapshot.

No tokens are read, written, or printed. Runtime media and local state are never
staged. Existing public remotes, unresolved merges, and staged unsafe paths stop
the backup instead of being rewritten.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

EXCLUDED_PARTS = frozenset(
    {
        ".git",
        ".venv",
        "node_modules",
        ".next",
        "data",
        "__pycache__",
        ".pytest_cache",
        ".ruff_cache",
        ".mypy_cache",
        "test-results",
        "playwright-report",
        ".cline",
        "outputs",
    }
)
ALLOWED_SUFFIXES = frozenset(
    {
        ".py",
        ".js",
        ".jsx",
        ".mjs",
        ".cjs",
        ".ts",
        ".tsx",
        ".css",
        ".html",
        ".json",
        ".jsonc",
        ".toml",
        ".yaml",
        ".yml",
        ".md",
        ".txt",
        ".in",
        ".lock",
        ".ps1",
        ".vbs",
        ".svg",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".ico",
        ".editorconfig",
        ".gitignore",
        ".gitattributes",
        ".prettierignore",
        ".clinerules",
        ".continuerules",
    }
)
ALLOWED_DOTFILES = frozenset(
    {
        ".gitignore",
        ".gitattributes",
        ".editorconfig",
        ".prettierignore",
        ".clinerules",
        ".continuerules",
    }
)
MAX_FILE_BYTES = 5 * 1024 * 1024
SECRET_PATTERNS = (
    re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb"\bgh[pousr]_[A-Za-z0-9]{30,}\b"),
    re.compile(rb"\bgithub_pat_[A-Za-z0-9_]{40,}\b"),
    re.compile(rb"\bsk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{32,}\b"),
    re.compile(rb"\bAIza[A-Za-z0-9_-]{30,}\b"),
    re.compile(rb"\bgsk_[A-Za-z0-9]{30,}\b"),
    re.compile(rb"\bAKIA[A-Z0-9]{16}\b"),
)


def excluded(relative: Path) -> bool:
    """Paths excluded from both change detection and all automatic commits."""
    parts = relative.parts
    lowered = tuple(part.lower() for part in parts)
    name = relative.name.lower()
    return (
        any(part in EXCLUDED_PARTS for part in lowered)
        or (
            lowered[:1] == (".continue",)
            and len(lowered) > 1
            and lowered[1]
            not in {"rules", "prompts", "assistants", "config.yaml", "config.yml", "config.json"}
        )
        or lowered[:2] == ("public", "cache")
        or name == "audit-report.md"
        or name.startswith(".audit")
        or name.startswith(".env")
        or name.endswith((".log", ".pyc", ".pyo", ".pem", ".pfx", ".key"))
        or any(word in name for word in ("credentials", "secrets", "token-cache"))
    )


def allowed(relative: Path) -> bool:
    return not excluded(relative) and (
        relative.suffix.lower() in ALLOWED_SUFFIXES or relative.name in ALLOWED_DOTFILES
    )


def source_paths(root: Path) -> list[Path]:
    files: list[Path] = []
    for directory, folders, names in os.walk(root, followlinks=False):
        parent = Path(directory)
        folders[:] = [
            name
            for name in folders
            if not excluded((parent / name).relative_to(root))
            and not (parent / name).is_symlink()
            and (parent / name).resolve().is_relative_to(root.resolve())
        ]
        for name in names:
            file = parent / name
            if (
                allowed(file.relative_to(root))
                and not file.is_symlink()
                and file.resolve().is_relative_to(root.resolve())
            ):
                files.append(file)
    return sorted(files, key=lambda file: file.relative_to(root).as_posix())


def source_fingerprint(root: Path) -> str:
    """Content hash, including filenames; excludes files written by the auditor."""
    digest = hashlib.sha256()
    for file in source_paths(root):
        try:
            size = file.stat().st_size
            modified = file.stat().st_mtime_ns
            data = file.read_bytes() if size <= MAX_FILE_BYTES else None
        except FileNotFoundError:
            # Editors commonly save through an atomic rename. The next scan will
            # observe the new file, and the stable-snapshot gate still applies.
            continue
        relative = file.relative_to(root).as_posix()
        digest.update(relative.encode("utf-8"))
        digest.update(b"\0")
        if size > MAX_FILE_BYTES:
            digest.update(f"oversized:{size}:{modified}".encode())
        else:
            digest.update(data or b"")
        digest.update(b"\0")
    return digest.hexdigest()


def command(args: list[str], root: Path, timeout: int = 90) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=root,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
        creationflags=0x08000000 if os.name == "nt" else 0,
    )


def candidate_paths(output: str) -> set[str]:
    """Parse NUL-delimited porcelain; rename sources are separate entries."""
    entries = output.split("\0")
    result: set[str] = set()
    index = 0
    while index < len(entries):
        entry = entries[index]
        index += 1
        if not entry:
            continue
        if len(entry) < 4:
            raise ValueError("Malformed Git status output")
        state, relative = entry[:2], entry[3:]
        result.add(relative)
        if "R" in state or "C" in state:
            if index >= len(entries) or not entries[index]:
                raise ValueError("Malformed Git rename output")
            result.add(entries[index])
            index += 1
    return result


def validate_candidates(root: Path, candidates: set[str]) -> list[str]:
    failures: list[str] = []
    for name in sorted(candidates):
        relative = Path(name)
        target = root / relative
        if (
            relative.is_absolute()
            or ".." in relative.parts
            or not allowed(relative)
            or not target.resolve().is_relative_to(root.resolve())
        ):
            failures.append(f"Excluded or unsupported backup path: {name}")
            continue
        if target.is_symlink():
            failures.append(f"Symlink excluded: {name}")
            continue
        if not target.exists():  # A tracked deletion is safe to record.
            continue
        if target.is_symlink() or not target.is_file():
            failures.append(f"Symlink or non-file excluded: {name}")
        elif target.stat().st_size > MAX_FILE_BYTES:
            failures.append(f"File exceeds the 5 MiB backup limit: {name}")
        elif any(pattern.search(target.read_bytes()) for pattern in SECRET_PATTERNS):
            failures.append(f"Possible credential detected; backup stopped: {name}")
    return failures


def github_remote(url: str) -> bool:
    if url.startswith("git@github.com:"):
        return bool(re.fullmatch(r"git@github\.com:[\w.-]+/[\w.-]+(?:\.git)?", url))
    parsed = urlparse(url)
    return (
        parsed.scheme == "https"
        and parsed.hostname == "github.com"
        and parsed.username is None
        and parsed.password is None
        and bool(re.fullmatch(r"/[\w.-]+/[\w.-]+(?:\.git)?", parsed.path))
    )


def backup_project(
    root: Path,
    verified_fingerprint: str,
    expected_fingerprint: str | None = None,
) -> dict[str, Any]:
    root = root.resolve()
    result: dict[str, Any] = {"status": "blocked", "message": "Backup has not run."}
    if not verified_fingerprint or (
        expected_fingerprint and verified_fingerprint != expected_fingerprint
    ):
        return {**result, "message": "A matching successful audit fingerprint is required."}
    if source_fingerprint(root) != verified_fingerprint:
        return {**result, "message": "Source changed after its audit; waiting for a new audit."}
    git = shutil.which("git")
    gh = shutil.which("gh")
    if not git:
        return {**result, "message": "Git is unavailable on PATH."}
    if not (root / ".git").exists():
        initialized = command([git, "init", "-b", "main"], root)
        if initialized.returncode:
            return {**result, "status": "failed", "message": "Git initialization failed."}
    branch = command([git, "symbolic-ref", "--quiet", "--short", "HEAD"], root)
    if branch.returncode or branch.stdout.strip() != "main":
        return {
            **result,
            "message": "Automatic backups require branch main; existing branch was preserved.",
        }
    conflicts = command([git, "diff", "--name-only", "--diff-filter=U"], root)
    if conflicts.returncode or conflicts.stdout.strip():
        return {**result, "message": "An unresolved merge prevents automatic backup."}
    status = command([git, "status", "--porcelain=v1", "-z", "--untracked-files=all"], root)
    if status.returncode:
        return {**result, "status": "failed", "message": "Git status failed."}
    candidates = candidate_paths(status.stdout)
    failures = validate_candidates(root, candidates)
    if failures:
        return {**result, "message": "; ".join(failures[:8])}
    if candidates:
        if source_fingerprint(root) != verified_fingerprint:
            return {**result, "message": "Source changed before staging; waiting for a new audit."}
        staged = command([git, "add", "-A", "--", *sorted(candidates)], root)
        if staged.returncode:
            return {**result, "status": "failed", "message": "Git staging failed."}
        staged_paths = command([git, "diff", "--cached", "--name-only", "-z"], root)
        staged_candidates = set(filter(None, staged_paths.stdout.split("\0")))
        if staged_paths.returncode or validate_candidates(root, staged_candidates):
            return {
                **result,
                "message": "The staged snapshot contains excluded paths; no commit was made.",
            }
        if source_fingerprint(root) != verified_fingerprint:
            return {**result, "message": "Source changed while staging; no commit was made."}
        timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        committed = command([git, "commit", "-m", f"Auto-Audit Verified Backup: {timestamp}"], root)
        if committed.returncode:
            return {
                **result,
                "status": "failed",
                "message": "Git commit failed; check local Git author configuration.",
            }
    head = command([git, "rev-parse", "--short", "HEAD"], root)
    commit = head.stdout.strip() if head.returncode == 0 else ""
    if not commit:
        return {**result, "message": "No committed source snapshot is available."}
    local = {
        "status": "local-only",
        "message": "Local verified backup committed.",
        "commit": commit,
    }
    if not gh or command([gh, "auth", "status", "--hostname", "github.com"], root, 20).returncode:
        return {
            **local,
            "message": "Local backup ready. Run gh auth login once to enable private GitHub backup.",
        }
    remote = command([git, "remote", "get-url", "origin"], root)
    if remote.returncode:
        login = command([gh, "api", "user", "--jq", ".login"], root, 20)
        if login.returncode or not re.fullmatch(r"[\w-]+", login.stdout.strip()):
            return {**local, "message": "GitHub identity lookup failed; local backup retained."}
        repository = f"{login.stdout.strip()}/western-wildlife-studio"
        existing = command([gh, "repo", "view", repository, "--json", "isPrivate"], root, 30)
        if existing.returncode == 0:
            return {
                **local,
                "message": "A GitHub repository with this name already exists. Configure its origin explicitly to avoid mixing histories.",
            }
        created = command(
            [gh, "repo", "create", repository, "--private", "--source=.", "--remote=origin"],
            root,
            60,
        )
        if created.returncode:
            return {
                **local,
                "message": "Private GitHub repository creation failed; local backup retained.",
            }
        remote = command([git, "remote", "get-url", "origin"], root)
    url = remote.stdout.strip()
    if remote.returncode or not github_remote(url):
        return {
            **local,
            "message": "Origin is not a credential-free GitHub URL; automatic push stopped.",
        }
    privacy = command([gh, "repo", "view", url, "--json", "isPrivate"], root, 30)
    try:
        private = privacy.returncode == 0 and json.loads(privacy.stdout).get("isPrivate") is True
    except (json.JSONDecodeError, AttributeError):
        private = False
    if not private:
        return {
            **local,
            "message": "Private repository status could not be verified; automatic push stopped.",
        }
    # gh configures a credential helper; no credential material enters the report.
    authentication = command([gh, "auth", "setup-git", "--hostname", "github.com"], root, 30)
    if authentication.returncode:
        return {
            **local,
            "message": "GitHub Git authentication setup failed; local backup retained.",
        }
    pushed = command([git, "push", "--set-upstream", "origin", "main"], root, 120)
    if pushed.returncode:
        return {
            **local,
            "message": "GitHub push failed or needs a normal history update; no force push was attempted.",
        }
    return {
        "status": "pushed",
        "message": "Verified source snapshot pushed to private GitHub origin/main.",
        "commit": commit,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--verified-fingerprint", required=True)
    parser.add_argument("--expected-fingerprint")
    arguments = parser.parse_args()
    try:
        result = backup_project(
            arguments.root, arguments.verified_fingerprint, arguments.expected_fingerprint
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        result = {
            "status": "failed",
            "message": "Backup failed; no credentials or process output were logged.",
        }
    print(json.dumps(result))
    return 0 if result["status"] in {"pushed", "local-only", "unchanged"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
