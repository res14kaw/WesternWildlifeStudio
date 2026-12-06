"""Synthesize scenes with an already-installed and cached Kokoro-82M model."""

from __future__ import annotations

import importlib.util
import json
import math
import os
import re
import sys
import wave
from contextlib import redirect_stdout
from pathlib import Path

SAMPLE_RATE = 24_000


def synthesize(directory: Path, voice: str, scenes: list[str], rate: int) -> list[list[dict]]:
    # A cached model makes this provider independent of network state.
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    from kokoro import KPipeline

    if not re.fullmatch(r"[ab][fm]_[a-z]+", voice):
        raise ValueError("Invalid Kokoro voice.")
    if type(rate) is not int or not -20 <= rate <= 20:
        raise ValueError("Invalid speech rate.")
    if not 1 <= len(scenes) <= 400 or any(
        not isinstance(text, str) or not 1 <= len(text) <= 500 for text in scenes
    ):
        raise ValueError("Invalid narration script.")

    pipeline = KPipeline(lang_code=voice[0], device="cpu")
    marks = []
    for index, text in enumerate(scenes):
        offset = 0
        words = []
        with wave.open(str(directory / f"kokoro-{index}.wav"), "wb") as output:
            output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
            for result in pipeline(text, voice=voice, speed=1 + rate / 100):
                if result.audio is None:
                    raise ValueError("Kokoro returned no waveform.")
                waveform = result.audio.detach().cpu().numpy().reshape(-1)
                pcm = (waveform.clip(-1, 1) * 32767).astype("<i2")
                output.writeframesraw(pcm.tobytes())
                for token in result.tokens or ():
                    start = getattr(token, "start_ts", None)
                    end = getattr(token, "end_ts", None)
                    label = str(token.text)
                    if (
                        label.strip()
                        and any(character.isalnum() for character in label)
                        and isinstance(start, (int, float))
                        and isinstance(end, (int, float))
                        and math.isfinite(start)
                        and math.isfinite(end)
                        and end > start >= 0
                    ):
                        words.append(
                            {
                                "text": label,
                                "startMs": round((offset / SAMPLE_RATE + start) * 1000),
                                "endMs": round((offset / SAMPLE_RATE + end) * 1000),
                            }
                        )
                offset += len(pcm)
        if offset == 0:
            raise ValueError("Kokoro returned an empty scene.")
        marks.append(words)
    return marks


def main() -> int:
    if importlib.util.find_spec("kokoro") is None:
        return 78
    # Misaki otherwise downloads a spaCy model during pronunciation setup.
    if importlib.util.find_spec("en_core_web_sm") is None:
        print("Cached Kokoro narration requires the local en_core_web_sm model.", file=sys.stderr)
        return 1
    try:
        manifest = Path(sys.argv[1]).resolve(strict=True)
        config = json.loads(manifest.read_text(encoding="utf-8"))
        with redirect_stdout(sys.stderr):
            words = synthesize(manifest.parent, config["voice"], config["scenes"], config["rate"])
    except (ImportError, OSError, RuntimeError, TypeError, ValueError, KeyError, IndexError):
        print("Cached Kokoro narration unavailable.", file=sys.stderr)
        return 1
    print(json.dumps(words))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
