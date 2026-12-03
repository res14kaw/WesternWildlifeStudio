"""Keep missing models and failed local inference out of the readiness gate."""

import sys
import urllib.error
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from start_local_model import main, runtime_environment, smoke_test  # noqa: E402
from worker_probe import DEFAULT_MODEL, probe  # noqa: E402


def test_probe_requires_actual_local_model():
    with patch("worker_probe.ollama_request", return_value={"models": []}):
        status = probe()
    assert status["ready"] is False
    assert status["model_installed"] is False
    assert status["hosted_fallback_enabled"] is False


def test_probe_requires_tool_capability():
    with patch(
        "worker_probe.ollama_request",
        side_effect=[{"models": [{"name": DEFAULT_MODEL}]}, {"capabilities": ["completion"]}],
    ):
        status = probe()
    assert status["ready"] is False
    assert status["tool_support"] is False


def test_probe_identifies_ready_local_model():
    with patch(
        "worker_probe.ollama_request",
        side_effect=[
            {"models": [{"name": DEFAULT_MODEL}]},
            {"capabilities": ["completion", "tools"]},
        ],
    ):
        status = probe()
    assert status["ready"] is True
    assert status["requires_api_key"] is False


def test_failed_endpoint_stays_blocked_without_leaking_error_body():
    with patch("worker_probe.ollama_request", side_effect=urllib.error.URLError("PRIVATE")):
        status = probe()
    assert status["ready"] is False
    assert "PRIVATE" not in status["status"]


def test_smoke_requires_the_requested_tool_and_arguments():
    with patch(
        "start_local_model.ollama_request",
        side_effect=[
            {"message": {"content": "STUDIO_LOCAL_OK"}},
            {"message": {"tool_calls": [{"function": {"name": "wrong"}}]}},
        ],
    ):
        result = smoke_test(DEFAULT_MODEL)
    assert result == {"text_generation": True, "tool_call": False}


def test_runtime_stays_on_loopback_and_serializes_models(tmp_path):
    environment = runtime_environment(tmp_path)
    assert environment["OLLAMA_HOST"] == "127.0.0.1:11434"
    assert environment["OLLAMA_NUM_PARALLEL"] == "1"
    assert environment["OLLAMA_MAX_LOADED_MODELS"] == "1"
    assert environment["OLLAMA_MODELS"] == str(tmp_path / "models")


def test_optional_startup_does_not_block_independent_auditor(tmp_path, capsys):
    with (
        patch("start_local_model.runtime_paths", return_value=(tmp_path, tmp_path / "ollama.exe")),
        patch("start_local_model.ensure_server", side_effect=RuntimeError("Runtime is missing")),
    ):
        result = main([])
    assert result == 0
    assert '"ready": false' in capsys.readouterr().out


def test_explicit_readiness_check_reports_failure(tmp_path, capsys):
    with (
        patch("start_local_model.runtime_paths", return_value=(tmp_path, tmp_path / "ollama.exe")),
        patch("start_local_model.ensure_server", side_effect=RuntimeError("Runtime is missing")),
    ):
        result = main(["--require-ready"])
    assert result == 2
    assert '"ready": false' in capsys.readouterr().out


def test_missing_model_is_optional_for_folder_open(tmp_path, capsys):
    with (
        patch("start_local_model.runtime_paths", return_value=(tmp_path, tmp_path / "ollama.exe")),
        patch("start_local_model.ensure_server", return_value=False),
        patch("start_local_model.probe", return_value={"ready": False, "model_installed": False}),
    ):
        result = main([])
    assert result == 0
    assert '"ready": false' in capsys.readouterr().out


def test_malformed_model_catalog_is_blocked_without_traceback():
    with patch("worker_probe.ollama_request", return_value={"models": None}):
        status = probe()
    assert status["ready"] is False
    assert "ValueError" in status["status"]


def test_malformed_tool_response_fails_smoke_without_traceback():
    with patch(
        "start_local_model.ollama_request",
        side_effect=[
            {"message": None},
            {"message": {"tool_calls": [{"function": {"arguments": "invalid"}}]}},
        ],
    ):
        result = smoke_test(DEFAULT_MODEL)
    assert result == {"text_generation": False, "tool_call": False}
