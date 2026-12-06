from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

from scripts import auto_github_backup as backup


def write(root: Path, name: str, text: str = "const ok = true;\n") -> Path:
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8")
    return target


def test_runtime_state_never_changes_source_fingerprint(tmp_path):
    write(tmp_path, "src/app.jsx")
    original = backup.source_fingerprint(tmp_path)
    for name in [
        "data/studio.json",
        ".env",
        ".venv/config.py",
        "public/cache/image.json",
        "exports/local-video/render receipt.json",
        "exports/local-video/description.txt",
        "dist-desktop/render-bundle/index.html",
        "dist-installer/windows/builder-effective-config.yaml",
        ".desktop-runtime/version.json",
        ".vscode/audit-report.md",
        ".vscode/.audit-state.json",
    ]:
        write(tmp_path, name, "local state and credentials")
    assert backup.source_fingerprint(tmp_path) == original
    write(tmp_path, "src/app.jsx", "const ok = false;\n")
    assert backup.source_fingerprint(tmp_path) != original


def test_worker_and_continue_rules_are_watched_but_chat_history_is_not(tmp_path):
    write(tmp_path, ".continue/rules/quality.md", "Audit every patch.")
    write(tmp_path, ".continue/config.yaml", "models: []")
    write(tmp_path, ".vscode/agents/qa.md", "Run tests.")
    write(tmp_path, ".github/instructions/qa.instructions.md", "Run tests.")
    original = backup.source_fingerprint(tmp_path)
    write(tmp_path, ".continue/sessions/private.json", "private conversation")
    assert backup.source_fingerprint(tmp_path) == original
    write(tmp_path, ".continue/rules/quality.md", "Audit changes and rerun tests.")
    assert backup.source_fingerprint(tmp_path) != original


def test_candidates_parse_spaces_and_renames():
    assert backup.candidate_paths("?? source file.py\0R  new name.py\0old name.py\0") == {
        "source file.py",
        "new name.py",
        "old name.py",
    }


def test_candidate_validation_blocks_secrets_large_files_and_media(tmp_path):
    write(tmp_path, "src/key.py", 'value = "' + "gh" + "p_" + "A" * 36 + '"\n')
    write(tmp_path, "src/oauth.py", 'value = "' + "GOCSPX" + "-" + "B" * 20 + '"\n')
    write(tmp_path, "src/big.json", "x" * (backup.MAX_FILE_BYTES + 1))
    local_receipt = "exports/local-video/render receipt.json"
    write(tmp_path, local_receipt, "private export receipt")
    packaged_code = "dist-installer/windows/win-unpacked/resources/app/desktop/main.mjs"
    write(tmp_path, packaged_code)
    failures = backup.validate_candidates(
        tmp_path,
        {
            "src/key.py",
            "src/oauth.py",
            "src/big.json",
            ".env",
            "clip.mp4",
            local_receipt,
            packaged_code,
        },
    )
    assert len(failures) == 7
    assert f"Excluded or unsupported backup path: {local_receipt}" in failures
    assert f"Excluded or unsupported backup path: {packaged_code}" in failures
    assert all("A" * 36 not in item and "B" * 20 not in item for item in failures)


def test_changed_source_prevents_any_git_invocation(tmp_path, monkeypatch):
    write(tmp_path, "src/app.jsx")
    fingerprint = backup.source_fingerprint(tmp_path)
    write(tmp_path, "src/app.jsx", "changed")
    monkeypatch.setattr(
        backup, "command", lambda *_args: pytest.fail("Git must not run on an unaudited snapshot")
    )
    result = backup.backup_project(tmp_path, fingerprint, fingerprint)
    assert result["status"] == "blocked"
    assert "Source changed" in result["message"]


def test_commit_failure_never_attempts_remote_or_push(tmp_path, monkeypatch):
    write(tmp_path, "src/app.jsx")
    (tmp_path / ".git").mkdir()
    fingerprint = backup.source_fingerprint(tmp_path)
    calls = []

    def run(args, *_args):
        calls.append(args)
        if args[1] == "symbolic-ref":
            output, code = "main\n", 0
        elif args[1] == "status":
            output, code = "?? src/app.jsx\0", 0
        elif args[1:3] == ["diff", "--cached"]:
            output, code = "src/app.jsx\0", 0
        elif args[1] == "commit":
            output, code = "", 1
        else:
            output, code = "", 0
        return subprocess.CompletedProcess(args, code, output, "")

    monkeypatch.setattr(backup.shutil, "which", lambda name: name)
    monkeypatch.setattr(backup, "command", run)
    result = backup.backup_project(tmp_path, fingerprint, fingerprint)
    assert result["status"] == "failed"
    assert all("push" not in args and "remote" not in args for args in calls)


def test_private_remote_guard_rejects_credentials_and_other_hosts():
    assert backup.github_remote("https://github.com/example/studio.git")
    assert backup.github_remote("git@github.com:example/studio.git")
    assert not backup.github_remote("https://user:secret@github.com/example/studio.git")
    assert not backup.github_remote("https://github.com.evil.test/example/studio.git")
    assert not backup.github_remote("https://github.com/example/studio.git?redirect=1")
    assert not backup.github_remote("https://github.com/example/studio.git\nhttps://github.com/x/y")


def test_public_repository_is_never_pushed(tmp_path, monkeypatch):
    write(tmp_path, "src/app.jsx")
    (tmp_path / ".git").mkdir()
    fingerprint = backup.source_fingerprint(tmp_path)
    calls = []
    metadata = []

    def run(args, *_args):
        calls.append(args)
        if args[1] == "symbolic-ref":
            output = "main\n"
        elif args[1] == "rev-parse":
            output = "a" * 40 + "\n"
        elif args[1] == "remote":
            output = "https://github.com/example/studio.git\n"
        else:
            output = ""
        return subprocess.CompletedProcess(args, 0, output, "")

    monkeypatch.setattr(backup.shutil, "which", lambda name: name)
    monkeypatch.setattr(backup, "command", run)
    monkeypatch.setattr(backup, "github_private", lambda *args: metadata.append(args) or False)
    result = backup.backup_project(tmp_path, fingerprint, fingerprint)
    assert result["status"] == "local-only"
    assert metadata[0][2] == "example/studio"
    assert all("push" not in args for args in calls)


@pytest.mark.parametrize("matching_receipt", [True, False])
def test_git_helper_push_is_verified_against_remote_main(tmp_path, monkeypatch, matching_receipt):
    write(tmp_path, "src/app.jsx")
    (tmp_path / ".git").mkdir()
    fingerprint = backup.source_fingerprint(tmp_path)
    remote, revision = "a" * 40, "b" * 40
    receipts = iter((remote, revision if matching_receipt else remote))
    calls = []

    def run(args, *_args):
        calls.append(args)
        if args[1] == "symbolic-ref":
            output = "main\n"
        elif args[1] == "rev-parse":
            output = revision
        elif args[1] == "remote":
            output = "https://github.com/example/studio.git\n"
        elif args[1] == "ls-remote":
            output = next(receipts) + "\trefs/heads/main\n"
        else:
            output = ""
        return subprocess.CompletedProcess(args, 0, output, "")

    monkeypatch.setattr(backup.shutil, "which", lambda name: "git" if name == "git" else None)
    monkeypatch.setattr(backup, "command", run)
    monkeypatch.setattr(backup, "github_private", lambda *_args: True)
    result = backup.backup_project(tmp_path, fingerprint)
    assert result["status"] == ("pushed" if matching_receipt else "local-only")
    pushes = [args for args in calls if "push" in args]
    assert len(pushes) == 1
    assert pushes[0][-2:] == ["origin", f"{revision}:refs/heads/main"]
    assert not any("force" in value for value in pushes[0])
    assert sum(args[1] == "ls-remote" for args in calls) == 2


@pytest.mark.skipif(not shutil.which("git"), reason="Git is unavailable")
def test_real_local_commit_excludes_runtime_and_does_not_require_github(tmp_path, monkeypatch):
    git = shutil.which("git")
    write(tmp_path, ".gitignore", "data/\n.env\n.venv/\n.vscode/audit-report.md\n.vscode/.audit*\n")
    write(tmp_path, "src/app.jsx")
    write(tmp_path, "data/studio.json", "private settings")
    write(tmp_path, ".env", "PRIVATE=local")
    subprocess.run([git, "init", "-b", "main"], cwd=tmp_path, check=True, capture_output=True)
    subprocess.run([git, "config", "user.name", "Auditor Test"], cwd=tmp_path, check=True)
    subprocess.run([git, "config", "user.email", "test@example.invalid"], cwd=tmp_path, check=True)
    original_which = backup.shutil.which
    monkeypatch.setattr(
        backup.shutil, "which", lambda name: None if name == "gh" else original_which(name)
    )
    fingerprint = backup.source_fingerprint(tmp_path)
    result = backup.backup_project(tmp_path, fingerprint, fingerprint)
    assert result["status"] == "local-only"
    tracked = subprocess.run(
        [git, "ls-files"], cwd=tmp_path, check=True, capture_output=True, text=True
    ).stdout.splitlines()
    assert tracked == [".gitignore", "src/app.jsx"]
