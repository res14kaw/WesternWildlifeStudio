"""Align generated narration with an optional local faster-whisper model."""

from __future__ import annotations

import json
import math
import sys
from difflib import SequenceMatcher
from pathlib import Path


def normalized_words(text: str) -> list[str]:
    return [
        cleaned
        for word in text.casefold().split()
        if (cleaned := "".join(letter for letter in word if letter.isalnum()))
    ]


def align(model_path: Path, directory: Path, scenes: list[dict]) -> list[list[dict]]:
    import numpy as np
    from faster_whisper import WhisperModel

    if not all(
        (model_path / name).is_file() for name in ("model.bin", "config.json", "tokenizer.json")
    ):
        raise ValueError("A local faster-whisper model directory is required.")
    if not 1 <= len(scenes) <= 400:
        raise ValueError("Invalid speech alignment request.")
    model = WhisperModel(
        str(model_path), device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True
    )
    results = []
    for scene in scenes:
        audio_file = Path(scene["pcm"]).resolve(strict=True)
        text = scene["text"]
        if (
            audio_file.parent != directory
            or audio_file.suffix != ".raw"
            or not 960 <= audio_file.stat().st_size <= 4_800_000
            or not isinstance(text, str)
            or not 1 <= len(text) <= 500
        ):
            raise ValueError("Invalid alignment media.")
        source = np.fromfile(audio_file, dtype="<i2")
        # 48 kHz mono to Whisper's 16 kHz mono, preserving the exact scene origin.
        audio = source[: len(source) // 3 * 3].reshape(-1, 3).mean(axis=1, dtype=np.float32) / 32768
        segments, _ = model.transcribe(
            audio,
            language="en",
            beam_size=1,
            word_timestamps=True,
            condition_on_previous_text=False,
        )
        marks = []
        for segment in segments:
            for word in segment.words or ():
                if (
                    word.word.strip()
                    and math.isfinite(word.start)
                    and math.isfinite(word.end)
                    and word.end > word.start >= 0
                ):
                    marks.append(
                        {
                            "text": word.word.strip(),
                            "startMs": round(word.start * 1000),
                            "endMs": round(word.end * 1000),
                        }
                    )
        spoken = normalized_words(" ".join(mark["text"] for mark in marks))
        ratio = SequenceMatcher(None, normalized_words(text), spoken, autojunk=False).ratio()
        results.append(marks if ratio >= 0.72 else [])
    return results


def main() -> int:
    try:
        manifest = Path(sys.argv[1]).resolve(strict=True)
        config = json.loads(manifest.read_text(encoding="utf-8"))
        model_path = Path(config["model"]).resolve(strict=True)
        marks = align(model_path, manifest.parent, config["scenes"])
    except (ImportError, IndexError, KeyError, OSError, RuntimeError, TypeError, ValueError):
        print("Local speech alignment unavailable.", file=sys.stderr)
        return 1
    print(json.dumps(marks))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
