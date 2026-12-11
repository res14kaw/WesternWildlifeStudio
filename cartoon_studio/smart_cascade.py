"""
Smart Multi-Provider AI Cascade Module.
Failover chain:
1. Gemini 3.5 Flash-Lite (Google AI Studio Key)
2. OpenRouter Free Models Router (Automatic fallback on 429 / rate limit)
3. Local Ollama (http://127.0.0.1:11434, offline fallback)
Includes one-click Magic Polish & Expand for Sitcom scripts.
"""

import json
import logging
import os
import urllib.error
import urllib.request

logger = logging.getLogger("SmartCascade")


def _clean_ollama_url(value: str) -> str:
    """Normalize to the clean local endpoint http://127.0.0.1:11434.

    Accepts a bare host:port (the OLLAMA_HOST server format, e.g.
    "127.0.0.1:11434") or a full URL with a trailing slash, and maps the
    localhost alias onto 127.0.0.1. Anything non-local falls back to the
    default local endpoint.
    """
    raw = (value or "").strip().rstrip("/")
    if not raw:
        return "http://127.0.0.1:11434"
    if "://" not in raw:
        raw = f"http://{raw}"
    from urllib.parse import urlparse

    parsed = urlparse(raw)
    if parsed.hostname in ("127.0.0.1", "localhost", "::1"):
        return f"http://127.0.0.1:{parsed.port or 11434}"
    return "http://127.0.0.1:11434"


class SmartAICascade:
    def __init__(self):
        self.google_key = os.environ.get("GOOGLE_AI_STUDIO_KEY", "")
        self.openrouter_key = os.environ.get("OPENROUTER_API_KEY", "")
        self.ollama_url = _clean_ollama_url(os.environ.get("OLLAMA_HOST", ""))

    def query(self, prompt: str, system_prompt: str = "") -> str:
        # 1. Try Gemini
        if self.google_key:
            try:
                res = self._call_gemini(prompt, system_prompt)
                if res:
                    return res
            except Exception as e:
                logger.warning(f"Gemini provider failed or rate-limited: {e}")

        # 2. Try OpenRouter
        if self.openrouter_key:
            try:
                res = self._call_openrouter(prompt, system_prompt)
                if res:
                    return res
            except Exception as e:
                logger.warning(f"OpenRouter provider failed: {e}")

        # 3. Try Local Ollama
        try:
            res = self._call_ollama(prompt, system_prompt)
            if res:
                return res
        except Exception as e:
            logger.warning(f"Local Ollama failed: {e}")

        # Fallback deterministic sitcom generator if all AI providers fail or offline
        return self._fallback_sitcom_expand(prompt)

    def _call_gemini(self, prompt: str, system: str) -> str:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={self.google_key}"
        data = {"contents": [{"parts": [{"text": f"{system}\n\n{prompt}"}]}]}
        req = urllib.request.Request(
            url, data=json.dumps(data).encode("utf-8"), headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return body["candidates"][0]["content"]["parts"][0]["text"]

    def _call_openrouter(self, prompt: str, system: str) -> str:
        url = "https://openrouter.ai/api/v1/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.openrouter_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "https://westernwildlife.studio",
            "X-Title": "Western Wildlife Studio",
        }
        data = {
            "model": "openrouter/free",
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ],
        }
        req = urllib.request.Request(url, data=json.dumps(data).encode("utf-8"), headers=headers)
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return body["choices"][0]["message"]["content"]

    def _call_ollama(self, prompt: str, system: str) -> str:
        url = f"{self.ollama_url}/api/generate"
        data = {"model": "llama3", "prompt": f"{system}\n\n{prompt}", "stream": False}
        req = urllib.request.Request(
            url, data=json.dumps(data).encode("utf-8"), headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return body.get("response", "")

    def _fallback_sitcom_expand(self, rough_idea: str) -> str:
        return f"""[TITLE] The Great Wild Shenanigans: {rough_idea[:40]}
[THUMBNAIL] Epic Wildlife Sitcom Comedy Moment with Arthur and Barnaby!
[ACT 1]
[NARRATOR] Deep in the untamed wilderness, where coffee runs out faster than daylight, our beloved wildlife crew faces their ultimate test.
[ARTHUR] (adjusting glasses) I'm telling you, Maya, if Barnaby eats another batch of director's props, we are shutting down production!
[SARAH] (laughing) Relax, Arthur! He just loves organic fiber.
[LEO] (flexing) More fiber means more stunt power! Watch this backflip!
[BARNABY] (snorting) Oink! More donuts or riot!
[MAYA] (sighing) Cut! Let's take it from the top, people!
[ACT 2]
[NARRATOR] Tune in next time for more hilarious forest mishaps!"""

    def magic_polish_and_expand(self, rough_script: str) -> str:
        system = "You are an expert TV sitcom showrunner and comedy writer. Rewrite and expand the user's rough idea into a full 5,800-character premium comedy episode featuring [ARTHUR], [SARAH], [LEO], [MAYA], [BARNABY], and [NARRATOR], complete with comedic timing cues and viral YouTube titles/thumbnails."
        return self.query(rough_script, system)


cascade = SmartAICascade()
