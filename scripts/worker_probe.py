"""Inspect local worker readiness without sending source or credentials anywhere."""

from __future__ import annotations

import argparse
import json
import urllib.error
import urllib.request
from typing import Any

LOCAL_ENDPOINT = "http://127.0.0.1:11434"
DEFAULT_MODEL = "qwen3:4b-instruct"


def ollama_request(
    route: str, payload: dict[str, Any] | None = None, timeout: float = 3
) -> dict[str, Any]:
    """Use the fixed loopback runtime, never a hosted fallback."""
    if not route.startswith("/api/") or ".." in route:
        raise ValueError("Only local Ollama API routes are allowed")
    data = json.dumps(payload).encode() if payload is not None else None
    request = urllib.request.Request(
        LOCAL_ENDPOINT + route,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST" if data is not None else "GET",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        value = json.load(response)
    if not isinstance(value, dict):
        raise ValueError("Unexpected Ollama response shape")
    return value


def probe(model: str = DEFAULT_MODEL, timeout: float = 3) -> dict[str, Any]:
    result: dict[str, Any] = {
        "provider": "ollama",
        "endpoint": LOCAL_ENDPOINT,
        "model": model,
        "ready": False,
        "hosted_fallback_enabled": False,
        "requires_api_key": False,
        "concurrent_models": 1,
    }
    try:
        models = ollama_request("/api/tags", timeout=timeout).get("models", [])
        if not isinstance(models, list):
            raise ValueError("Unexpected model list")
        installed = any(item.get("name") == model for item in models if isinstance(item, dict))
        result["server_reachable"] = True
        result["model_installed"] = installed
        if not installed:
            result["status"] = "blocked: local model is not installed"
            return result
        info = ollama_request("/api/show", {"model": model}, timeout=timeout)
        capabilities = info.get("capabilities", [])
        if not isinstance(capabilities, list):
            raise ValueError("Unexpected model capabilities")
        result["capabilities"] = capabilities
        result["tool_support"] = "tools" in capabilities
        result["ready"] = result["tool_support"]
        result["status"] = "ready" if result["ready"] else "blocked: model lacks tool support"
    except (OSError, ValueError, urllib.error.URLError) as error:
        # Error types are enough; responses and environment can contain private data.
        result["status"] = f"blocked: local runtime unavailable ({type(error).__name__})"
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="Print machine-readable readiness")
    parser.add_argument("--model", default=DEFAULT_MODEL)
    args = parser.parse_args()
    status = probe(args.model)
    if args.json:
        print(json.dumps(status, indent=2))
    else:
        print(f"Studio local workers: {status['status']} ({args.model})")
    return 0 if status["ready"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
