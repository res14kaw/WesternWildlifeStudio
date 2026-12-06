"""Back up only an unchanged, successfully audited source snapshot.

The configured Git helper authenticates to GitHub. Its credential stays in
memory and is never logged. Runtime media and local state stay outside the
source backup.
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
from http.client import HTTPException, HTTPSConnection
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

EXCLUDED_PARTS = frozenset(
    {
        ".git",
        ".venv",
        "node_modules",
        ".next",
        ".desktop-runtime",
        "dist-desktop",
        "dist-installer",
        "data",
        "__pycache__",
        ".pytest_cache",
        ".ruff_cache",
        ".mypy_cache",
        "test-results",
        "playwright-report",
        ".cline",
        "outputs",
        "exports",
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
    re.compile(rb"\bGOCSPX-[A-Za-z0-9_-]{18,}\b"),
    re.compile(rb"\bya29\.[A-Za-z0-9_-]{30,}\b"),
    re.compile(rb"\b1//[A-Za-z0-9_-]{38,}\b"),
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


def command(
    args: list[str], root: Path, timeout: int = 90, *, input_text: str | None = None
) -> subprocess.CompletedProcess[str]:
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "Never"}
    for name in (
        "GIT_TRACE",
        "GIT_TRACE_CURL",
        "GIT_CURL_VERBOSE",
        "GCM_TRACE",
        "GCM_TRACE_SECRETS",
    ):
        env.pop(name, None)
    return subprocess.run(
        args,
        cwd=root,
        env=env,
        input=input_text,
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
        if not target.is_file():
            failures.append(f"Non-file excluded: {name}")
        elif target.stat().st_size > MAX_FILE_BYTES:
            failures.append(f"File exceeds the 5 MiB backup limit: {name}")
        else:
            data = target.read_bytes()
            if any(pattern.search(data) for pattern in SECRET_PATTERNS):
                failures.append(f"Possible credential detected; backup stopped: {name}")
    return failures


def github_repository(url: str) -> str | None:
    if any(character in url for character in "\t\r\n"):
        return None
    if url.startswith("git@github.com:"):
        repository = url.removeprefix("git@github.com:")
    else:
        parsed = urlparse(url)
        if parsed.scheme != "https" or parsed.netloc.lower() != "github.com":
            return None
        if parsed.query or parsed.fragment or parsed.params:
            return None
        repository = parsed.path.removeprefix("/")
    repository = repository.removesuffix(".git")
    return repository if re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+", repository) else None


def github_remote(url: str) -> bool:
    return github_repository(url) is not None


def github_private(git: str, root: Path, repository: str) -> bool:
    credential = command(
        [git, "credential", "fill"],
        root,
        20,
        input_text=f"protocol=https\nhost=github.com\npath={repository}.git\n\n",
    )
    if credential.returncode:
        return False
    values = dict(line.split("=", 1) for line in credential.stdout.splitlines() if "=" in line)
    token = values.get("password", "")
    if not token or values.get("host") != "github.com":
        return False

    # A direct HTTPS request neither follows repository redirects nor passes credentials to a CLI.
    connection = HTTPSConnection("api.github.com", timeout=20)
    try:
        connection.request(
            "GET",
            "/repos/" + repository,
            headers={
                "Accept": "application/vnd.github+json",
                "Authorization": "Bearer " + token,
                "User-Agent": "WesternWildlifeStudioBackup",
            },
        )
        response = connection.getresponse()
        if response.status != 200:
            return False
        result = json.loads(response.read(1024 * 1024))
        return (
            isinstance(result, dict)
            and result.get("private") is True
            and result.get("visibility") == "private"
            and str(result.get("full_name", "")).casefold() == repository.casefold()
        )
    except (OSError, HTTPException, ValueError):
        return False
    finally:
        connection.close()


def remote_main(git: str, root: Path) -> str | None:
    receipt = command([git, "ls-remote", "--refs", "origin", "refs/heads/main"], root, 40)
    if receipt.returncode:
        return None
    match = re.fullmatch(r"([0-9a-f]{40})\trefs/heads/main", receipt.stdout.strip())
    return match[1] if match else None


def outgoing_issue(git: str, root: Path, remote: str, revision: str) -> str | None:
    commits = command([git, "rev-list", f"{remote}..{revision}"], root, 30)
    if commits.returncode:
        return "GitHub history needs a normal local history update."
    checked: set[tuple[str, str]] = set()
    for commit in commits.stdout.splitlines():
        changed = command(
            [
                git,
                "diff-tree",
                "--root",
                "--no-commit-id",
                "--name-only",
                "--diff-filter=ACMRT",
                "-m",
                "-r",
                "-z",
                commit,
            ],
            root,
        )
        if changed.returncode:
            return "The outgoing commit could not be inspected."
        for name in set(filter(None, changed.stdout.split("\0"))):
            if not allowed(Path(name)):
                return f"An outgoing commit contains an excluded backup path: {name}"
            ref = f"{commit}:{name}"
            blob = command([git, "rev-parse", ref], root)
            if blob.returncode:
                return "An outgoing file could not be inspected."
            key = (name, blob.stdout.strip())
            if key in checked:
                continue
            checked.add(key)
            size = command([git, "cat-file", "-s", ref], root)
            if size.returncode or not size.stdout.strip().isdigit():
                return "An outgoing file could not be inspected."
            if int(size.stdout) > MAX_FILE_BYTES:
                return f"An outgoing file exceeds the 5 MiB backup limit: {name}"
            data = command([git, "cat-file", "blob", ref], root)
            if data.returncode:
                return "An outgoing file could not be inspected."
            if any(pattern.search(data.stdout.encode("utf-8")) for pattern in SECRET_PATTERNS):
                return f"An outgoing commit contains a possible credential: {name}"
    return None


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
    head = command([git, "rev-parse", "HEAD"], root)
    revision = head.stdout.strip() if head.returncode == 0 else ""
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        return {**result, "message": "No committed source snapshot is available."}
    local = {
        "status": "local-only",
        "message": "Local verified backup committed.",
        "commit": revision[:12],
    }

    fetch = command([git, "remote", "get-url", "--all", "origin"], root)
    push = command([git, "remote", "get-url", "--push", "--all", "origin"], root)
    repository = github_repository(fetch.stdout.strip()) if not fetch.returncode else None
    push_repository = github_repository(push.stdout.strip()) if not push.returncode else None
    if not repository or not push_repository or repository.casefold() != push_repository.casefold():
        return {
            **local,
            "message": "Automatic backup needs one matching GitHub fetch and push repository.",
        }
    if not github_private(git, root, repository):
        return {
            **local,
            "message": "The saved Git credential could not verify the repository is private.",
        }
    previous = remote_main(git, root)
    if not previous:
        return {**local, "message": "GitHub main could not be read. The local backup is available."}
    if previous == revision:
        return {
            **local,
            "status": "pushed",
            "message": "GitHub main already matches the verified local source snapshot.",
            "remote_commit": revision,
        }

    issue = outgoing_issue(git, root, previous, revision)
    if issue:
        return {**local, "message": issue}
    pushed = command(
        [
            git,
            "-c",
            "remote.origin.mirror=false",
            "-c",
            "http.followRedirects=false",
            "push",
            "--no-follow-tags",
            "--no-recurse-submodules",
            "origin",
            f"{revision}:refs/heads/main",
        ],
        root,
        120,
    )
    if pushed.returncode:
        return {
            **local,
            "message": "GitHub could not accept the normal push. The local backup is available.",
        }
    if remote_main(git, root) != revision:
        return {**local, "message": "The push completed, but GitHub main could not be verified."}
    return {
        "status": "pushed",
        "message": "Verified source snapshot pushed to private GitHub origin/main.",
        "commit": revision[:12],
        "remote_commit": revision,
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
