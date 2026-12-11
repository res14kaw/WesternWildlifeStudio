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


class DirectedTakeUnavailable(ValueError):
    """The runtime did not provide exact, verifiable scene offsets."""


class DirectedTakeTooLong(ValueError):
    """The complete take did not fit at its natural rate."""


# Every voice shipped in the pinned voices-v1.0.bin follows
# "<lang><f|m>_<name>" (af_*, bm_*, jf_*, zm_*, ...). Accept all of them and
# let the engine reject a name that is not in the model, instead of rejecting
# whole languages (or, worse, silently substituting another voice).
VOICE_PATTERN = r"[a-z][fm]_[a-z0-9_]+"
_LANGUAGE_BY_PREFIX = {
    "a": "en-us",
    "b": "en-gb",
    "e": "es",
    "f": "fr-fr",
    "h": "hi",
    "i": "it",
    "j": "ja",
    "p": "pt-br",
    "z": "cmn",
}


def voice_language(voice: str) -> str:
    return _LANGUAGE_BY_PREFIX.get(voice[0], "en-us")


def validate_script(
    voice: str, scenes: list[str], rate: int, voices: list[str] | None = None
) -> None:
    if not isinstance(voice, str) or not re.fullmatch(VOICE_PATTERN, voice):
        raise ValueError("Invalid Kokoro voice.")
    if voices is not None and (
        not isinstance(voices, list)
        or len(voices) != len(scenes)
        or any(
            not isinstance(item, str) or not re.fullmatch(VOICE_PATTERN, item) for item in voices
        )
    ):
        raise ValueError("Invalid Kokoro voice for a narration scene.")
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


def write_onnx_audio(file: Path, audio, sample_rate: int) -> None:
    import numpy as np

    if (
        sample_rate != SAMPLE_RATE
        or len(audio) < SAMPLE_RATE * 0.15
        or not np.isfinite(audio).all()
    ):
        raise ValueError("Kokoro returned invalid spoken audio.")
    with wave.open(str(file), "wb") as output:
        output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        output.writeframes(np.round(audio.clip(-1, 1) * 32767).astype("<i2").tobytes())


def synthesize_directed(
    engine, directory: Path, voice: str, scenes: list[str], rate: int, language: str, budget: int
) -> dict:
    if type(budget) is not int or not 1200 <= budget <= 60_000 or not 2 <= len(scenes) <= 8:
        raise DirectedTakeUnavailable("Invalid directed narration window.")
    if not engine.has_timings:
        raise DirectedTakeUnavailable("Kokoro did not expose a duration output.")
    # Keep a checked mapping to scene text without resynthesizing or cutting the waveform.
    # The ONNX pass receives every phoneme, including the punctuation and pauses, together.
    parts = [engine.tokenizer.phonemize(text, language) for text in scenes]
    joined = " ".join(parts)
    if any(not part for part in parts) or len(joined) > 1200:
        raise DirectedTakeUnavailable("The directed script cannot be mapped to timed phonemes.")
    try:
        audio, sample_rate, timed = engine.create_timed(
            joined, voice=voice, speed=1 + rate / 100, is_phonemes=True, continuous=True
        )
    except ValueError as error:
        raise DirectedTakeUnavailable("The local engine could not provide a timed take.") from error
    if len(timed) != len(joined) or "".join(item.phoneme for item in timed) != joined:
        raise DirectedTakeUnavailable("The ONNX timing tokens do not match the spoken plan.")
    if len(audio) * 1000 > budget * SAMPLE_RATE:
        raise DirectedTakeTooLong("The complete take exceeds its natural-speed budget.")
    spans = []
    cursor = 0
    previous_end = 0
    for part in parts:
        start = round(timed[cursor].start * SAMPLE_RATE)
        end = round(timed[cursor + len(part) - 1].end * SAMPLE_RATE)
        if not previous_end <= start < end <= len(audio):
            raise DirectedTakeUnavailable("The ONNX scene timings do not match the rendered PCM.")
        spans.append({"startSample": start, "endSample": end})
        previous_end = end
        cursor += len(part) + 1
    write_onnx_audio(directory / "kokoro-take.wav", audio, sample_rate)
    return {"sampleRate": sample_rate, "samples": len(audio), "spans": spans}


def synthesize_onnx(
    directory: Path,
    voice: str,
    scenes: list[str],
    rate: int,
    model_home: Path,
    directed_budget_ms: int | None = None,
    voices_for_scenes: list[str] | None = None,
):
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
    if directed_budget_ms is not None:
        # A directed take is one continuous performance by one voice; a
        # multi-voice script must go through the per-scene path below.
        if voices_for_scenes and len(set(voices_for_scenes)) > 1:
            raise DirectedTakeUnavailable("A directed take uses a single voice.")
        return synthesize_directed(
            engine, directory, voice, scenes, rate, voice_language(voice), directed_budget_ms
        )
    for index, phrase in enumerate(scenes):
        # Route each scene to its own requested voice (and that voice's
        # language). Falling back to one shared voice here is what made
        # different characters sound identical.
        scene_voice = voices_for_scenes[index] if voices_for_scenes else voice
        audio, sample_rate = engine.create(
            phrase,
            voice=scene_voice,
            speed=1 + rate / 100,
            lang=voice_language(scene_voice),
            sentence_pause=0.19,
            clause_pause=0.09,
        )
        write_onnx_audio(directory / f"kokoro-{index}.wav", audio, sample_rate)
    # The ONNX model reports phonemes. Let Studio label word timing as estimated unless its
    # optional local aligner confirms the words.
    return [[] for _ in scenes]


def synthesize(
    directory: Path,
    voice: str,
    scenes: list[str],
    rate: int,
    voices_for_scenes: list[str] | None = None,
) -> list[list[dict]]:
    from kokoro import KPipeline

    # One pipeline per language prefix, created lazily: scenes keep the exact
    # voice they asked for instead of collapsing onto the first scene's voice.
    pipelines: dict[str, object] = {}
    marks = []
    for index, text in enumerate(scenes):
        scene_voice = voices_for_scenes[index] if voices_for_scenes else voice
        pipeline = pipelines.setdefault(
            scene_voice[0], KPipeline(lang_code=scene_voice[0], device="cpu")
        )
        offset = 0
        words = []
        with wave.open(str(directory / f"kokoro-{index}.wav"), "wb") as output:
            output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
            for result in pipeline(text, voice=scene_voice, speed=1 + rate / 100):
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
        # Optional per-scene voices: scene i is spoken by voices[i]. Absent
        # (every existing caller), all scenes use the single `voice`.
        voices_for_scenes = config.get("voices")
        validate_script(voice, scenes, rate, voices_for_scenes)
        with redirect_stdout(sys.stderr):
            if config.get("modelHome"):
                words = synthesize_onnx(
                    manifest.parent,
                    voice,
                    scenes,
                    rate,
                    Path(config["modelHome"]),
                    config.get("directedBudgetMs"),
                    voices_for_scenes,
                )
            else:
                # Misaki may fetch a pronunciation model when one is missing.
                for package in ("kokoro", "en_core_web_sm"):
                    if importlib.util.find_spec(package) is None:
                        return 78
                words = synthesize(manifest.parent, voice, scenes, rate, voices_for_scenes)
    except DirectedTakeTooLong:
        return 79
    except DirectedTakeUnavailable:
        return 80
    except (ImportError, OSError, RuntimeError, TypeError, ValueError, KeyError, IndexError):
        print("Cached Kokoro narration unavailable.", file=sys.stderr)
        return 1
    print(json.dumps(words))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
