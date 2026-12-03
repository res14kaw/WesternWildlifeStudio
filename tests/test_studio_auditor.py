from __future__ import annotations

from pathlib import Path
from urllib.error import HTTPError

import pytest

from scripts import studio_auditor as auditor


def source(root: Path):
    (root / "app.py").write_text("value = 1\n", encoding="utf-8")


def test_failed_checks_never_commit_or_push(tmp_path, monkeypatch):
    source(tmp_path)
    monkeypatch.setattr(
        auditor,
        "code_checks",
        lambda _root: [auditor.Check("Regression", False, "Broken expectation")],
    )
    monkeypatch.setattr(
        auditor,
        "backup_project",
        lambda *_args: pytest.fail("Failing code must never be backed up as verified"),
    )
    state = auditor.audit_once(tmp_path, skip_network=True)
    assert not state["code_passed"]
    assert state["backup"]["status"] == "blocked"
    assert "FAIL" in (tmp_path / ".vscode/audit-report.md").read_text(encoding="utf-8")


def test_external_api_failure_does_not_claim_pipeline_healthy(tmp_path, monkeypatch):
    source(tmp_path)
    monkeypatch.setattr(
        auditor, "code_checks", lambda _root: [auditor.Check("Regression", True, "Passed")]
    )
    monkeypatch.setattr(
        auditor,
        "provider_health",
        lambda: [{"name": "Commons", "state": "degraded", "detail": "HTTP 429"}],
    )
    monkeypatch.setattr(
        auditor,
        "backup_project",
        lambda *_args: {"status": "local-only", "message": "Verified code saved locally."},
    )
    state = auditor.audit_once(tmp_path)
    assert state["code_passed"]
    assert state["network_status"] == "degraded"
    assert "Provider connectivity: degraded" in (tmp_path / ".vscode/audit-report.md").read_text(
        encoding="utf-8"
    )


def test_report_does_not_reveal_token_or_password(tmp_path, monkeypatch):
    source(tmp_path)
    secret = "gh" + "p_" + "A" * 36
    monkeypatch.setattr(
        auditor,
        "code_checks",
        lambda _root: [auditor.Check("Diagnostic", False, f"{secret} password=hidden")],
    )
    auditor.audit_once(tmp_path, backup=False, skip_network=True)
    report = (tmp_path / ".vscode/audit-report.md").read_text(encoding="utf-8")
    assert secret not in report
    assert "password=hidden" not in report
    assert "[REDACTED]" in report


def test_optional_provider_unauthorized_is_classified_explicitly(monkeypatch):
    def fail(*_args, **_kwargs):
        raise HTTPError("https://example.invalid", 401, "Unauthorized", {}, None)

    monkeypatch.setattr(auditor.urllib.request, "urlopen", fail)
    result = auditor.network_probe("Pexels", "https://example.invalid")
    assert result["state"] == "credentials-required"
    assert "401" in result["detail"]


def test_duplicate_daemon_is_rejected_and_lock_releases(tmp_path):
    with auditor.Singleton(tmp_path):
        with pytest.raises(RuntimeError, match="already running"):
            with auditor.Singleton(tmp_path):
                pytest.fail("Second daemon must not acquire the same lock")
    with auditor.Singleton(tmp_path):
        pass


def test_edit_during_validation_prevents_clean_audit(tmp_path, monkeypatch):
    source(tmp_path)
    (tmp_path / "package.json").write_text(
        '{"scripts":{"lint":"eslint .","test":"node --test"}}', encoding="utf-8"
    )
    python = tmp_path / "python.exe"
    python.write_text("", encoding="utf-8")
    monkeypatch.setattr(auditor, "runtime", lambda _root: (python, "node", tmp_path / "npm-cli.js"))

    def check(name, _args, _root, _timeout=180):
        if name == "Python tests":
            (tmp_path / "app.py").write_text("value = 2\n", encoding="utf-8")
        return auditor.Check(name, True, "Passed")

    monkeypatch.setattr(auditor, "run_check", check)
    checks = auditor.code_checks(tmp_path)
    stable = next(item for item in checks if item.name == "Stable validation snapshot")
    assert not stable.passed
