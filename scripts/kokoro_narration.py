"""Synthesize scene narration using verified local Kokoro-82M weights."""

from __future__ import annotations

import hashlib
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
MODEL = "kokoro-v1.0.int8.onnx"
VOICES = "voices-v1.0.bin"
MODEL_HASH = "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c"
VOICES_HASH = "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"


def validate_script(voice: str, scenes: list[str], rate: int) -> None:
    if not re.fullmatch(r"[ab][fm]_[a-z]+", voice):
        raise ValueError("Invalid Kokoro voice.")
    if type(rate) is not int or not -20 <= rate <= 20:
        raise ValueError("Invalid speech rate.")
    if not 1 <= len(scenes) <= 600 or any(
        not isinstance(text, str) or not 1 <= len(text) <= 500 for text in scenes
    ):
        raise ValueError("Invalid narration script.")


def verify_model(path: Path, expected: str) -> Path:
    file = path.resolve(strict=True)
    with file.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != expected:
            raise ValueError("The local Kokoro model or voices did not match the Studio runtime.")
    return file


def synthesize_onnx(directory: Path, voice: str, scenes: list[str], rate: int, model_home: Path):
    import numpy as np
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    model = verify_model(model_home / MODEL, MODEL_HASH)
    voices = verify_model(model_home / VOICES, VOICES_HASH)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(model), sess_options=options, providers=["CPUExecutionProvider"]
    )
    engine = Kokoro.from_session(session, voices_path=str(voices))
    language = "en-gb" if voice.startswith("b") else "en-us"
    for index, phrase in enumerate(scenes):
        audio, sample_rate = engine.create(
            phrase,
            voice=voice,
            speed=1 + rate / 100,
            lang=language,
            sentence_pause=0.19,
            clause_pause=0.09,
        )
        if (
            sample_rate != SAMPLE_RATE
            or len(audio) < SAMPLE_RATE * 0.15
            or not np.isfinite(audio).all()
        ):
            raise ValueError("Kokoro returned invalid spoken audio.")
        with wave.open(str(directory / f"kokoro-{index}.wav"), "wb") as output:
            output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
            output.writeframes(np.round(audio.clip(-1, 1) * 32767).astype("<i2").tobytes())
    # The ONNX model reports phonemes. Let Studio label word timing as estimated unless its
    # optional local aligner confirms the words.
    return [[] for _ in scenes]


def synthesize(directory: Path, voice: str, scenes: list[str], rate: int) -> list[list[dict]]:
    from kokoro import KPipeline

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
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    try:
        manifest = Path(sys.argv[1]).resolve(strict=True)
        config = json.loads(manifest.read_text(encoding="utf-8"))
        voice, scenes, rate = config["voice"], config["scenes"], config["rate"]
        validate_script(voice, scenes, rate)
        with redirect_stdout(sys.stderr):
            if config.get("modelHome"):
                words = synthesize_onnx(
                    manifest.parent, voice, scenes, rate, Path(config["modelHome"])
                )
            else:
                # Misaki may fetch a pronunciation model when one is missing.
                for package in ("kokoro", "en_core_web_sm"):
                    if importlib.util.find_spec(package) is None:
                        return 78
                words = synthesize(manifest.parent, voice, scenes, rate)
    except (ImportError, OSError, RuntimeError, TypeError, ValueError, KeyError, IndexError):
        print("Cached Kokoro narration unavailable.", file=sys.stderr)
        return 1
    print(json.dumps(words))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
