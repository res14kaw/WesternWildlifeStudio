"""Synthesize two local Kokoro characters and generate Rhubarb mouth cues."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import subprocess
import tempfile
import wave
from pathlib import Path

SAMPLE_RATE = 24_000
CHARACTERS = {"pip": ("am_michael", 0.97), "luma": ("af_heart", 1.01)}
MOUTH_SHAPES = frozenset("ABCDEFGHX")
MODEL_FILE = "kokoro-v1.0.int8.onnx"
VOICES_FILE = "voices-v1.0.bin"
MODEL_HASH = "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c"
VOICES_HASH = "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"
RHUBARB_HASH = "9e289c6b5939ef6b306a61e8105ec721fd8d52b3ce950d08891ea3cc7df5718d"


def file_hash(path: Path) -> str:
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def pinned_file(path: Path, expected: str) -> Path:
    pathname = path.resolve(strict=True)
    if file_hash(pathname) != expected:
        raise ValueError(
            f"Kids Story runtime hash mismatch: {pathname.name}. Repair the local tools."
        )
    return pathname


def read_storyboard(path: Path) -> list[list[dict]]:
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    scenes = data.get("scenes") if isinstance(data, dict) else None
    if not isinstance(scenes, list) or not 1 <= len(scenes) <= 60:
        raise ValueError("The storyboard must contain between one and 60 scenes.")
    result = []
    speakers = set()
    for index, scene in enumerate(scenes, 1):
        if not isinstance(scene, dict) or not isinstance(scene.get("lines"), list):
            raise ValueError(f"Scene {index} requires a lines array.")
        lines = []
        for number, line in enumerate(scene["lines"], 1):
            if not isinstance(line, dict):
                raise ValueError(f"Scene {index}, line {number} must be an object.")
            speaker = line.get("speaker")
            text = line.get("text")
            if not isinstance(speaker, str) or speaker not in CHARACTERS:
                raise ValueError(f"Unrecognized speaker on scene {index}, line {number}.")
            if not isinstance(text, str) or not text.strip() or len(text) > 350:
                raise ValueError(f"Invalid dialogue on scene {index}, line {number}.")
            speakers.add(speaker)
            lines.append({"speaker": speaker, "text": " ".join(text.split())})
        result.append(lines)
    if speakers != CHARACTERS.keys():
        raise ValueError("The pilot must include dialogue from both characters.")
    return result


def rhubarb_cues(executable: Path, wav: Path, text: str, duration: float) -> list[dict]:
    dialog = wav.with_suffix(".txt")
    cue_file = wav.with_suffix(".json")
    dialog.write_text(text + "\n", encoding="utf-8")
    result = subprocess.run(
        [
            str(executable),
            "--quiet",
            "--threads",
            "1",
            "--recognizer",
            "pocketSphinx",
            "--exportFormat",
            "json",
            "--dialogFile",
            str(dialog),
            "--output",
            str(cue_file),
            str(wav),
        ],
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
    )
    if result.returncode:
        raise RuntimeError(f"Rhubarb failed on {wav.name}: {result.stderr.strip()[-500:]}")
    data = json.loads(cue_file.read_text(encoding="utf-8-sig"))
    if abs(float(data["metadata"]["duration"]) - duration) > 0.06:
        raise ValueError(f"Rhubarb audio duration differs from the WAV: {wav.name}")
    cues = []
    previous_end = 0.0
    for original in data["mouthCues"]:
        start = float(original["start"])
        end = min(duration, float(original["end"]))
        shape = original["value"]
        if (
            not math.isfinite(start)
            or not math.isfinite(end)
            or start < 0
            or start < previous_end - 0.001
            or shape not in MOUTH_SHAPES
        ):
            raise ValueError(f"Invalid timed mouth shape in {wav.name}.")
        if end > start:
            cues.append({"start": start, "end": end, "value": shape})
            previous_end = end
    audible_shapes = {cue["value"] for cue in cues if cue["value"] != "X"}
    minimum_shapes = 1 if len(text.split()) == 1 else 2
    if len(cues) < 2 or len(audible_shapes) < minimum_shapes:
        raise ValueError(f"Rhubarb did not find varied speech mouth shapes in {wav.name}.")
    return cues


def speak(engine, line: dict, wav: Path) -> dict:
    import numpy as np

    voice, speed = CHARACTERS[line["speaker"]]
    samples, rate, timings = engine.create_timed(
        line["text"],
        voice=voice,
        speed=speed,
        lang="en-us",
        sentence_pause=0.18,
        clause_pause=0.10,
    )
    if (
        rate != SAMPLE_RATE
        or not timings
        or not np.isfinite(samples).all()
        or len(samples) < rate * 0.15
    ):
        raise ValueError(f"Kokoro did not provide a valid spoken line for {wav.name}.")
    peak = float(np.max(np.abs(samples)))
    rms = float(np.sqrt(np.mean(samples**2)))
    if peak < 0.025 or rms < 0.005:
        raise ValueError(f"Kokoro waveform for {wav.name} is too quiet.")
    gain = min(0.16 / rms, 0.84 / peak)
    pcm = np.round(samples * gain * 32767).astype("<i2")
    with wave.open(str(wav), "wb") as output:
        output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        output.writeframes(pcm.tobytes())
    with wave.open(str(wav), "rb") as output:
        duration = output.getnframes() / output.getframerate()
    return {
        **line,
        "voice": voice,
        "file": wav.name,
        "durationSeconds": duration,
        "durationSamples": len(samples),
        "peakDbfs": round(20 * math.log10(peak * gain), 2),
        "sha256": file_hash(wav),
    }


def prepare(args: argparse.Namespace) -> None:
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    storyboard = args.storyboard.resolve(strict=True)
    scenes = read_storyboard(storyboard)
    model = pinned_file(args.model_home / MODEL_FILE, MODEL_HASH)
    voices = pinned_file(args.model_home / VOICES_FILE, VOICES_HASH)
    rhubarb = pinned_file(args.rhubarb, RHUBARB_HASH)
    rhubarb_version = subprocess.run(
        [str(rhubarb), "--version"],
        capture_output=True,
        text=True,
        timeout=10,
        check=True,
    ).stdout.strip()

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(model), sess_options=options, providers=["CPUExecutionProvider"]
    )
    engine = Kokoro.from_session(session, voices_path=str(voices))
    args.output.mkdir(parents=True, exist_ok=True)
    generated_scenes = []
    with tempfile.TemporaryDirectory(prefix="dialogue-", dir=args.output) as temporary:
        staging = Path(temporary)
        line_count = 0
        for index, lines in enumerate(scenes, 1):
            prepared = []
            for number, line in enumerate(lines, 1):
                wav = staging / f"scene-{index:02d}-line-{number:02d}.wav"
                speech = speak(engine, line, wav)
                speech["mouthCues"] = rhubarb_cues(
                    rhubarb, wav, line["text"], speech["durationSeconds"]
                )
                prepared.append(speech)
                line_count += 1
                print(
                    f"Scene {index} line {number}: {speech['speaker']}, "
                    f"{speech['durationSeconds']:.2f}s, {len(speech['mouthCues'])} mouth cues",
                    flush=True,
                )
            generated_scenes.append({"lines": prepared})
        report = {
            "sampleRate": SAMPLE_RATE,
            "scenes": generated_scenes,
            "storyboardSha256": file_hash(storyboard),
            "voiceEngine": {
                "name": "Kokoro-82M (kokoro-onnx)",
                "modelSha256": MODEL_HASH,
                "voicesSha256": VOICES_HASH,
            },
            "lipSync": {
                "engine": rhubarb_version,
                "recognizer": "pocketSphinx",
                "binarySha256": RHUBARB_HASH,
            },
            "lineCount": line_count,
        }
        manifest = staging / "dialogue.json"
        manifest.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        for wav in staging.glob("*.wav"):
            wav.replace(args.output / wav.name)
        manifest.replace(args.output / manifest.name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("storyboard", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--model-home", type=Path, required=True)
    parser.add_argument("--rhubarb", type=Path, required=True)
    prepare(parser.parse_args())


if __name__ == "__main__":
    main()
