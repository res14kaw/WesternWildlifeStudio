"""Start the Studio's local Ollama server with bounded laptop resource use."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import time
from pathlib import Path
from typing import Any

from worker_probe import DEFAULT_MODEL, ollama_request, probe


def runtime_paths() -> tuple[Path, Path]:
    appdata = os.environ.get("LOCALAPPDATA")
    if not appdata:
        raise RuntimeError("LOCALAPPDATA is unavailable")
    root = Path(appdata) / "WesternWildlifeStudio" / "tools" / "ollama"
    return root, root / "ollama.exe"


def runtime_environment(root: Path) -> dict[str, str]:
    return {
        **os.environ,
        "OLLAMA_HOST": "127.0.0.1:11434",
        "OLLAMA_MODELS": str(root / "models"),
        "OLLAMA_NUM_PARALLEL": "1",
        "OLLAMA_MAX_LOADED_MODELS": "1",
        "OLLAMA_CONTEXT_LENGTH": "4096",
        "OLLAMA_KEEP_ALIVE": "2m",
        "OLLAMA_NO_CLOUD": "1",
        # Avoid multiplexed-download resets seen on some Windows network paths.
        "GODEBUG": f"{os.environ.get('GODEBUG', '')},http2client=0".lstrip(","),
    }


def ensure_server(root: Path, executable: Path) -> bool:
    """Reuse an existing loopback server; return whether a new one was started."""
    try:
        ollama_request("/api/version")
        return False
    except (OSError, ValueError):
        pass
    if not executable.is_file():
        raise RuntimeError("Portable Ollama is missing; restore tools/ollama/ollama.exe")
    (root / "models").mkdir(parents=True, exist_ok=True)
    (root / "logs").mkdir(parents=True, exist_ok=True)
    with (root / "logs" / "server.log").open("ab") as log:
        options: dict[str, Any] = {
            "cwd": root,
            "env": runtime_environment(root),
            "stdin": subprocess.DEVNULL,
            "stdout": log,
            "stderr": subprocess.STDOUT,
            "close_fds": True,
        }
        if os.name == "nt":
            options["creationflags"] = (
                subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
            )
        else:
            options["start_new_session"] = True
        process = subprocess.Popen([str(executable), "serve"], **options)
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        try:
            ollama_request("/api/version")
            return True
        except (OSError, ValueError):
            if process.poll() is not None:
                raise RuntimeError("Local model server exited; see tools/ollama/logs/server.log")
            time.sleep(0.5)
    raise RuntimeError("Local model server did not become ready within40seconds")


def smoke_test(model: str) -> dict[str, bool]:
    """Run a bounded text and tool-call check without application/source context."""
    common = {
        "model": model,
        "stream": False,
        "think": False,
        "keep_alive": "2m",
        "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 64},
    }
    response = ollama_request(
        "/api/chat",
        {
            **common,
            "messages": [{"role": "user", "content": "Return exactly STUDIO_LOCAL_OK."}],
        },
        timeout=90,
    )
    message = response.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    text_ok = isinstance(content, str) and content.strip() == "STUDIO_LOCAL_OK"
    response = ollama_request(
        "/api/chat",
        {
            **common,
            "messages": [
                {
                    "role": "user",
                    "content": "Call get_studio_status for studio western-wildlife. Use the tool only.",
                }
            ],
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": "get_studio_status",
                        "description": "Get local Studio status",
                        "parameters": {
                            "type": "object",
                            "properties": {"studio": {"type": "string"}},
                            "required": ["studio"],
                        },
                    },
                }
            ],
        },
        timeout=90,
    )
    message = response.get("message")
    calls = message.get("tool_calls", []) if isinstance(message, dict) else []
    tool_ok = False
    if isinstance(calls, list):
        for call in calls:
            function = call.get("function") if isinstance(call, dict) else None
            arguments = function.get("arguments") if isinstance(function, dict) else None
            if (
                isinstance(function, dict)
                and isinstance(arguments, dict)
                and function.get("name") == "get_studio_status"
                and arguments.get("studio") == "western-wildlife"
            ):
                tool_ok = True
                break
    return {"text_generation": text_ok, "tool_call": tool_ok}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pull", action="store_true", help="Install the local model if absent")
    parser.add_argument(
        "--smoke", action="store_true", help="Check bounded generation and tool use"
    )
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument(
        "--require-ready",
        action="store_true",
        help="Exit nonzero if inference is unavailable (folder-open startup is optional)",
    )
    args = parser.parse_args(argv)
    require_ready = args.require_ready or args.pull or args.smoke
    if ":cloud" in args.model or "/" in args.model:
        parser.error("Use an installed local model tag; hosted models are disabled")
    try:
        root, executable = runtime_paths()
        started = ensure_server(root, executable)
        status = probe(args.model, timeout=10)
        if args.pull and not status.get("model_installed"):
            (root / "logs").mkdir(parents=True, exist_ok=True)
            with (root / "logs" / "model-pull.log").open("ab") as log:
                result = subprocess.run(
                    [str(executable), "pull", args.model],
                    cwd=root,
                    env=runtime_environment(root),
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    timeout=3600,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                    check=False,
                )
            if result.returncode:
                raise RuntimeError("Model download failed; see tools/ollama/logs/model-pull.log")
            status = probe(args.model, timeout=10)
        status["started_server"] = started
        if args.smoke and status["ready"]:
            status["smoke_test"] = smoke_test(args.model)
            status["ready"] = all(status["smoke_test"].values())
            if not status["ready"]:
                status["status"] = "blocked: local generation/tool smoke test failed"
        print(json.dumps(status, indent=2))
        return 0 if status["ready"] or not require_ready else 2
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        print(
            json.dumps(
                {
                    "ready": False,
                    "status": "unavailable: local inference needs setup",
                    "error": str(error),
                    "independent_auditor_can_run": True,
                }
            )
        )
        return 2 if require_ready else 0


if __name__ == "__main__":
    raise SystemExit(main())
