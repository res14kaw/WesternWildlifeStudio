# Studio workers

The four role files in this folder are the shared worker specifications. VS Code discovers their native equivalents in .github/agents/*.agent.md. Cline loads .clinerules/; Continue loads .continue/rules/. The Continue local profile is .continue/assistants/studio-local.yaml. Select **Studio Local Workers** in Continue's configuration selector. This profile uses only Ollama at 127.0.0.1:11434 and qwen3:4b-instruct; it contains no API key or hosted fallback.

Start the local runtime with:

```powershell
.\.venv\Scripts\python.exe scripts/start_local_model.py
.\.venv\Scripts\python.exe scripts/worker_probe.py --json
```

Definitions are selectable task specializations, not four permanently running language-model processes. The continuous auditor runs deterministic checks independently. One local model is shared serially to leave RAM for the Studio and Remotion. Native Chat agent definitions inherit the chosen Chat model; select a local Ollama model before invoking them. Installing a free extension does not fund a hosted model.

Folder-open model startup is optional: if the runtime or model is unavailable, it reports that status and lets independent linting and auditing continue. Use `scripts/start_local_model.py --require-ready` for a strict readiness check. Explicit `--pull` or `--smoke` setup checks also exit nonzero on failure. Startup does not download weights or run inference on every folder open.

## Installation evidence

The portable CPU runtime installed on 2026-12-04 is Ollama 0.40.19. Its 32 files passed ZIP CRC verification from the official release's HTTPS byte ranges, and all 28 executable/DLL signatures validated. Per-file SHA-256 and signature receipts are in `%LOCALAPPDATA%/WesternWildlifeStudio/tools/ollama/cpu-install-manifest.json` and `cpu-signatures.json`. The full CUDA-containing archive hash was not verified; unused GPU files were omitted.

The initial qwen3:4b-instruct download did not complete: repeated blob transfers stalled or returned EOF, and an independent 1 MiB download test timed out after 45 seconds at approximately 20 KiB/s. Partial model files were retained for a later resume. The probe command above reports actual readiness; the runtime installation alone does not mean inference is available. When the connection can sustain the model download, resume and verify with:

```powershell
.\.venv\Scripts\python.exe scripts/start_local_model.py --pull --smoke
```

## Provider policy

- Local Ollama: preferred zero-key route; model weights must be installed and the server must respond. CPU generation can be slow. A short model/tool smoke test proves basic operation, not autonomous coding quality.
- Groq: requires an API key and a free-tier account; rate limits apply. No credentials or hosted routing were configured.
- Gemini: requires an API key and a supported free-tier model/project. Paid billing can change costs. No credentials or hosted routing were configured.
- OpenRouter: API key required. Only its free router or explicit :free variants qualify; availability and quotas vary. No hosted fallback was configured.
- Pollinations: current generation APIs require a secret key and prepaid credit. The old text.pollinations.ai URL is not configured as a keyless fallback.

Use official provider terms and asset licenses for media. Free API access does not prove commercial-use rights or guaranteed coverage for every animal. Missing material must remain an explicit source gap.

## Official references

- [VS Code custom agents](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference)
- [VS Code instructions](https://code.visualstudio.com/docs/agents/reference/custom-instructions-reference)
- [Cline rules](https://docs.cline.bot/customization/cline-rules)
- [Cline local models](https://docs.cline.bot/running-models-locally/overview)
- [Continue rules](https://docs.continue.dev/customize/deep-dives/rules)
- [Continue Ollama](https://docs.continue.dev/customize/model-providers/top-level/ollama)
- [Ollama Windows](https://docs.ollama.com/windows)
- [Qwen3 tags](https://ollama.com/library/qwen3/tags)
- [Groq quickstart](https://console.groq.com/docs/quickstart)
- [Gemini free and paid tiers](https://ai.google.dev/gemini-api/docs/pricing)
- [OpenRouter free models](https://openrouter.ai/collections/free-models/)
- [Pollinations authentication](https://github.com/pollinations/pollinations/blob/main/gen.pollinations.ai/src/docs/authentication.md)
