"""Debounced local quality checks, provider reachability, and verified backups.

The only automatic repairs are Ruff's safe fixes and Python formatting. JavaScript
or application failures are reported for the QA worker; this daemon never guesses
at application edits, installs packages, kills a server, or renders to Desktop.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import AbstractContextManager
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from .auto_github_backup import (
        SECRET_PATTERNS,
        backup_project,
        source_fingerprint,
        source_paths,
    )
    from .media_audit import audit_media
except ImportError:  # Direct script execution from VS Code's task.
    from auto_github_backup import SECRET_PATTERNS, backup_project, source_fingerprint, source_paths
    from media_audit import audit_media

ROOT = Path(__file__).resolve().parents[1]
PROVIDERS = {
    "Wikimedia Commons": "https://commons.wikimedia.org/w/api.php?action=query&format=json&meta=siteinfo&siprop=general",
    "iNaturalist": "https://api.inaturalist.org/v1/taxa/1",
    "Internet Archive": "https://archive.org/advancedsearch.php?q=mediatype%3Aaudio&rows=0&output=json",
    "Openverse": "https://api.openverse.org/v1/images/?q=wildlife&page_size=1",
    "Wikipedia": "https://en.wikipedia.org/w/api.php?action=query&titles=Ruby-throated_hummingbird&format=json",
    "NASA Image & Video Library": "https://images-api.nasa.gov/search?q=Earth&media_type=image&page_size=1",
    "GBIF": "https://api.gbif.org/v1/species/match?name=Archilochus%20colubris",
    "YouTube public feeds": "https://www.youtube.com/feeds/videos.xml?channel_id=UC0ylLr49b5EY8PB3Zy5uybg",
    "Pollinations public models": "https://gen.pollinations.ai/v1/models",
    "Xeno-canto": "https://xeno-canto.org/api/3/recordings?query=bird",
    "Pexels": "https://api.pexels.com/v1/curated?per_page=1",
    "Pixabay": "https://pixabay.com/api/?q=wildlife&per_page=3",
}
OPTIONAL_AUTH_PROVIDERS = frozenset({"Xeno-canto", "Pexels", "Pixabay"})


@dataclass
class Check:
    name: str
    passed: bool
    detail: str
    duration_seconds: float = 0.0


def scrub(text: str) -> str:
    encoded = text.encode("utf-8", errors="replace")
    for pattern in SECRET_PATTERNS:
        encoded = pattern.sub(b"[REDACTED]", encoded)
    text = encoded.decode("utf-8", errors="replace")
    text = re.sub(
        r"(?i)(api[_-]?key|access[_-]?token|authorization|password)(\s*[:=]\s*)[^\s,;]+",
        r"\1\2[REDACTED]",
        text,
    )
    text = re.sub(r"(?i)(https?://)[^/\s:@]+:[^/\s@]+@", r"\1[REDACTED]@", text)
    return text[-6000:]


def run_check(name: str, args: list[str], root: Path, timeout: int = 180) -> Check:
    start = time.monotonic()
    try:
        process = subprocess.run(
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
        output = scrub((process.stdout + "\n" + process.stderr).strip())
        return Check(
            name,
            process.returncode == 0,
            output or f"Exit code {process.returncode}.",
            round(time.monotonic() - start, 2),
        )
    except subprocess.TimeoutExpired:
        return Check(
            name,
            False,
            f"Timed out after {timeout} seconds; no background retry was spawned.",
            round(time.monotonic() - start, 2),
        )
    except OSError:
        return Check(
            name,
            False,
            "Required executable could not be started.",
            round(time.monotonic() - start, 2),
        )


def runtime(root: Path) -> tuple[Path, str | None, Path | None]:
    python = root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    portable = (
        Path(os.environ.get("LOCALAPPDATA", ""))
        / "WesternWildlifeStudio/tools/node-v26.14.0-win-x64/node.exe"
    )
    node = str(portable) if portable.is_file() else shutil.which("node")
    npm = Path(node).parent / "node_modules/npm/bin/npm-cli.js" if node else None
    return python, node, npm if npm and npm.is_file() else None


def network_probe(name: str, url: str) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "WesternWildlifeStudio-Auditor/2.0 (https://www.youtube.com/channel/UC0ylLr49b5EY8PB3Zy5uybg)",
            "Accept": "application/json, application/atom+xml",
        },
    )
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=6) as response:
            response.read(512)
            status = response.status
        state = "reachable" if 200 <= status < 300 else "degraded"
        detail = f"HTTP {status}; reachability only, not proof of usable licensed media."
    except urllib.error.HTTPError as error:
        if name in OPTIONAL_AUTH_PROVIDERS and error.code in {400, 401, 403}:
            state, detail = (
                "credentials-required",
                f"HTTP {error.code}; an optional provider key is required or access is restricted.",
            )
        else:
            state, detail = (
                "degraded",
                f"HTTP {error.code}; provider unavailable, restricted, or rate limited.",
            )
    except (OSError, urllib.error.URLError, TimeoutError):
        state, detail = "degraded", "Connection failed or timed out. No credentials were sent."
    return {
        "name": name,
        "state": state,
        "detail": detail,
        "seconds": round(time.monotonic() - started, 2),
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


def provider_health() -> list[dict[str, Any]]:
    with concurrent.futures.ThreadPoolExecutor(max_workers=7) as pool:
        return list(pool.map(lambda item: network_probe(*item), PROVIDERS.items()))


def code_checks(root: Path) -> list[Check]:
    python, node, npm = runtime(root)
    checks: list[Check] = []
    if not python.is_file():
        return [
            Check(
                "Python virtual environment",
                False,
                "Create .venv and install requirements-dev.txt before running the auditor.",
            )
        ]
    checks.append(
        run_check("Ruff safe fixes", [str(python), "-m", "ruff", "check", "--fix", "."], root)
    )
    checks.append(run_check("Ruff formatting", [str(python), "-m", "ruff", "format", "."], root))
    # The hash must span all validation, not just the subsequent network probes:
    # an edit made while pytest/ESLint run has not been fully tested.
    validation_fingerprint = source_fingerprint(root)
    checks.append(run_check("Ruff clean check", [str(python), "-m", "ruff", "check", "."], root))
    checks.append(run_check("Python tests", [str(python), "-m", "pytest", "-q"], root, 180))
    if not node:
        checks.append(Check("Node runtime", False, "Node.js is unavailable."))
        return checks
    syntax_files = [
        file for file in source_paths(root) if file.suffix.lower() in {".js", ".mjs", ".cjs"}
    ]
    syntax_failures: list[str] = []
    for file in syntax_files:
        check = run_check("JavaScript syntax", [node, "--check", str(file)], root, 30)
        if not check.passed:
            syntax_failures.append(f"{file.relative_to(root).as_posix()}: {check.detail}")
    checks.append(
        Check(
            "JavaScript syntax",
            not syntax_failures,
            "\n".join(syntax_failures)
            or f"{len(syntax_files)} JavaScript modules parsed successfully; JSX is covered by ESLint.",
        )
    )
    package = json.loads((root / "package.json").read_text(encoding="utf-8"))
    for script, title in [("lint", "JavaScript/JSX lint"), ("test", "JavaScript regression tests")]:
        if script not in package.get("scripts", {}):
            checks.append(Check(title, False, f"package.json has no {script} script."))
        elif npm:
            checks.append(run_check(title, [node, str(npm), "run", script], root, 180))
        else:
            npm_command = shutil.which("npm.cmd" if os.name == "nt" else "npm")
            checks.append(
                run_check(title, [npm_command, "run", script], root, 180)
                if npm_command
                else Check(title, False, "npm is unavailable.")
            )
    checks.append(
        run_check(
            "FFmpeg and Remotion readiness",
            [node, str(root / "scripts/studio_health.mjs")],
            root,
            45,
        )
    )
    unchanged = source_fingerprint(root) == validation_fingerprint
    checks.append(
        Check(
            "Stable validation snapshot",
            unchanged,
            "Source stayed unchanged during all checks."
            if unchanged
            else "Source changed while checks were running; another audit is required.",
        )
    )
    return checks


def atomic_json(file: Path, value: Any) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    temp = file.with_name(file.name + f".{os.getpid()}.tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    temp.replace(file)


def report(root: Path, state: dict[str, Any]) -> None:
    timestamps = [
        datetime.fromisoformat(item["checked_at"])
        for item in state["providers"]
        if item.get("checked_at")
    ]
    state["network_cached_age_seconds"] = (
        round(max(0.0, (datetime.now(timezone.utc) - min(timestamps)).total_seconds()))
        if timestamps
        else 0
    )
    lines = [
        "# Continuous Studio Auditor & GitHub Backup",
        "",
        f"Updated: {state['timestamp']}",
        "",
        f"**Code audit: {'PASS' if state['code_passed'] else 'FAIL'}. Provider connectivity: {state['network_status']}.**",
        "",
        "Scope: source lint, regression tests, dependency/runtime readiness, and bounded public API probes. "
        "This is not a promise that every species has licensed assets or that a full video export has passed.",
        "",
        "## Local checks",
        "",
    ]
    for check in state["checks"]:
        lines += [
            f"### {'PASS' if check['passed'] else 'FAIL'}: {check['name']}",
            "",
            "```text",
            scrub(check["detail"]).replace("```", "'''"),
            "```",
            "",
        ]
    lines += [
        "## Provider reachability",
        "",
        f"Cached provider result age: {state.get('network_cached_age_seconds', 0)} seconds. Probes are reused for at most 15 minutes during watch mode; --once probes afresh.",
        "",
        "| Provider | State | Evidence | Last checked (UTC) |",
        "| --- | --- | --- | --- |",
    ]
    for provider in state["providers"]:
        lines.append(
            f"| {provider['name']} | {provider['state']} | {provider['detail']} | {provider.get('checked_at', 'not recorded')} |"
        )
    if not state["providers"]:
        lines.append(
            "| All providers | not checked | Network checks were explicitly skipped. | — |"
        )
    backup = state["backup"]
    lines += ["", "## Backup", "", f"**{backup['status']}** — {backup['message']}", ""]
    if backup.get("commit"):
        lines += [f"Local commit: `{backup['commit']}`", ""]
    lines += [
        "## Automatic repair policy",
        "",
        "Only Ruff safe fixes and Python formatting run automatically. Failing application tests or "
        "external APIs are reported for the QA worker; no speculative application patch, dependency "
        "installation, server termination, or Desktop video export is attempted.",
        "",
        "Changes made during an audit trigger another debounced pass. A source snapshot is committed "
        "only after local checks pass and its fingerprint stays unchanged. Optional provider keys "
        "are never read from Studio data or written to this report.",
        "",
    ]
    destination = root / ".vscode/audit-report.md"
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp = destination.with_name(f".audit-report.{os.getpid()}.tmp")
    temp.write_text("\n".join(lines), encoding="utf-8")
    temp.replace(destination)


def audit_once(
    root: Path,
    *,
    backup: bool = True,
    skip_network: bool = False,
    cached_providers: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    before = source_fingerprint(root)
    checks = code_checks(root)
    audited = source_fingerprint(root)
    providers = (
        []
        if skip_network
        else cached_providers
        if cached_providers is not None
        else provider_health()
    )
    stable = source_fingerprint(root) == audited
    passed = all(check.passed for check in checks) and stable
    if not stable:
        checks.append(
            Check(
                "Stable source snapshot",
                False,
                "Files changed during the audit; another pass is required.",
            )
        )
    network_status = (
        "not checked"
        if skip_network
        else "degraded"
        if any(item["state"] == "degraded" for item in providers)
        else "reachable (some optional providers may require credentials)"
    )
    result = {"status": "disabled", "message": "Backup was explicitly disabled for this run."}
    if backup and not passed:
        result = {
            "status": "blocked",
            "message": "Local checks failed or source changed; no commit or push was attempted.",
        }
    elif backup:
        try:
            result = backup_project(root, audited, audited)
        except (OSError, ValueError, subprocess.SubprocessError):
            result = {
                "status": "failed",
                "message": "Backup command failed or timed out; no credential or raw process output was logged.",
            }
    state = {
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "code_passed": passed,
        "network_status": network_status,
        "checks": [asdict(check) for check in checks],
        "providers": providers,
        "backup": result,
        "fingerprint": audited,
        "source_repaired": before != audited,
    }
    timestamps = [
        datetime.fromisoformat(item["checked_at"]) for item in providers if item.get("checked_at")
    ]
    state["network_cached_age_seconds"] = (
        round(max(0.0, (datetime.now(timezone.utc) - min(timestamps)).total_seconds()))
        if timestamps
        else 0
    )
    report(root, state)
    atomic_json(root / ".vscode/.audit-state.json", state)
    return state


class Singleton(AbstractContextManager):
    """Per-workspace loopback port lock: the OS releases it on every process exit."""

    def __init__(self, root: Path):
        import hashlib

        value = hashlib.sha256(str(root.resolve()).lower().encode()).digest()
        self.port = 39000 + int.from_bytes(value[:2], "big") % 20000
        self.socket: socket.socket | None = None

    def __enter__(self):
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            self.socket.bind(("127.0.0.1", self.port))
            self.socket.listen(1)
        except OSError as error:
            self.socket.close()
            raise RuntimeError(
                "A Studio auditor is already running for this workspace (or its lock port is occupied)."
            ) from error
        return self

    def __exit__(self, *args):
        if self.socket:
            self.socket.close()


def watch(root: Path, interval: float, debounce: float, backup: bool, skip_network: bool) -> None:
    observed = source_fingerprint(root)
    audited: str | None = None
    changed_at = time.monotonic() - debounce
    providers: list[dict[str, Any]] | None = None
    network_checked = 0.0
    last_audit = 0.0
    last_passed = True
    last_backup_attempt = 0.0
    last_state: dict[str, Any] | None = None
    while True:
        current = source_fingerprint(root)
        if current != observed:
            observed, changed_at = current, time.monotonic()
        network_due = not skip_network and time.monotonic() - network_checked >= 900
        retry_due = not last_passed and time.monotonic() - last_audit >= 60
        if (
            observed != audited or network_due or retry_due
        ) and time.monotonic() - changed_at >= debounce:
            if network_due:
                providers = None
            refreshed_network = providers is None
            state = audit_once(
                root, backup=backup, skip_network=skip_network, cached_providers=providers
            )
            providers = state["providers"]
            if refreshed_network:
                network_checked = time.monotonic()
            last_audit = time.monotonic()
            last_passed = state["code_passed"]
            last_backup_attempt = time.monotonic()
            last_state = state
            audited = state["fingerprint"] if state["code_passed"] else observed
            # Ruff may safely rewrite files; a subsequent user edit still invalidates this hash.
            observed = source_fingerprint(root)
            if observed != state["fingerprint"]:
                audited, changed_at = None, time.monotonic()
            print(
                f"Studio audit: {'PASS' if state['code_passed'] else 'FAIL'}; providers {state['network_status']}; backup {state['backup']['status']}.",
                flush=True,
            )
        elif (
            backup
            and last_state
            and last_passed
            and observed == audited
            and last_state["backup"]["status"] != "pushed"
            and time.monotonic() - last_backup_attempt >= 60
        ):
            # Logging into gh does not edit source. Retry only the verified
            # snapshot's backup, without rerunning checks or public API probes.
            try:
                last_state["backup"] = backup_project(
                    root, last_state["fingerprint"], last_state["fingerprint"]
                )
            except (OSError, ValueError, subprocess.SubprocessError):
                last_state["backup"] = {
                    "status": "failed",
                    "message": "Backup retry failed; local history was preserved.",
                }
            last_backup_attempt = time.monotonic()
            last_state["timestamp"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            report(root, last_state)
            atomic_json(root / ".vscode/.audit-state.json", last_state)
            print(f"Studio backup retry: {last_state['backup']['status']}.", flush=True)
        time.sleep(interval)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true")
    mode.add_argument("--watch", action="store_true")
    mode.add_argument("--media", type=Path, help="Run technical upload QA on one local MP4.")
    parser.add_argument("--receipt", type=Path, help="Render receipt for --media.")
    parser.add_argument("--ffmpeg", help="FFmpeg executable for --media.")
    parser.add_argument("--ffprobe", help="FFprobe executable for --media.")
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--interval", type=float, default=2.0)
    parser.add_argument("--debounce", type=float, default=3.0)
    parser.add_argument("--no-backup", action="store_true")
    parser.add_argument("--skip-network", action="store_true")
    args = parser.parse_args()
    if args.media:
        if not args.receipt:
            parser.error("--receipt is required with --media")
        outcome = audit_media(
            args.media, args.receipt, args.root, ffmpeg=args.ffmpeg, ffprobe=args.ffprobe
        )
        print(json.dumps(outcome))
        return 0 if outcome["passed"] else 1
    if args.receipt or args.ffmpeg or args.ffprobe:
        parser.error("--receipt, --ffmpeg and --ffprobe require --media")
    if args.interval < 0.2 or args.debounce < 0:
        parser.error("interval must be >= 0.2 seconds and debounce must be nonnegative")
    try:
        with Singleton(args.root):
            if args.watch:
                print("Studio auditor is watching. Report: .vscode/audit-report.md", flush=True)
                print("STUDIO_AUDITOR_READY", flush=True)
                watch(
                    args.root, args.interval, args.debounce, not args.no_backup, args.skip_network
                )
                return 0
            state = audit_once(args.root, backup=not args.no_backup, skip_network=args.skip_network)
            print(
                json.dumps(
                    {
                        "code_passed": state["code_passed"],
                        "network_status": state["network_status"],
                        "backup": state["backup"],
                    }
                )
            )
            return 0 if state["code_passed"] else 1
    except KeyboardInterrupt:
        return 0
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as error:
        print(f"Studio auditor stopped: {scrub(str(error))}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
