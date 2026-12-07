"""Sample-accurate dialogue, mouth cues, three stems, and an EBU R128 master."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import wave
from contextlib import ExitStack
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

import numpy as np

SAMPLE_RATE = 48_000
VOICE_RATE = 24_000
MOUTH_SHAPES = frozenset("ABCDEFGHX")
_MODEL_FILES = {
    "kokoro-v1.0.int8.onnx": "ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}
_RHUBARB_SHA = "9e289c6b5939ef6b306a61e8105ec721fd8d52b3ce950d08891ea3cc7df5718d"


def _hash_file(file: Path) -> str:
    with file.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def _hash_payload(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode("utf-8")).hexdigest()


def _pin(file: Path, expected: str) -> Path:
    file = file.resolve(strict=True)
    if _hash_file(file) != expected:
        raise ValueError(f"The local audio runtime failed verification: {file.name}.")
    return file


def _runtime(config: dict) -> Path:
    default = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    return (
        Path(
            config.get("runtime")
            or os.environ.get("WWS_KIDS_RUNTIME")
            or default / "WesternWildlifeStudio" / "kids-runtime"
        )
        .expanduser()
        .resolve()
    )


def _run(command: list, *, timeout: int = 180, binary: bool = False):
    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
        encoding=None if binary else "utf-8",
        errors=None if binary else "replace",
    )
    if result.returncode:
        err = result.stderr.decode("utf-8", "replace") if binary else result.stderr
        raise RuntimeError(
            f"{Path(command[0]).name} failed (exit {result.returncode}): {err.strip()[-1100:]}"
        )
    return result


def _sample_count(file: Path, rate: int = VOICE_RATE, channels: int = 1) -> int:
    with wave.open(str(file), "rb") as wav:
        if (
            wav.getframerate() != rate
            or wav.getnchannels() != channels
            or wav.getcomptype() != "NONE"
        ):
            raise ValueError(f"Unexpected PCM format in {file.name}.")
        return wav.getnframes()


def _write_pcm(file: Path, samples: np.ndarray, rate: int = VOICE_RATE) -> None:
    channels = 1 if samples.ndim == 1 else samples.shape[1]
    with wave.open(str(file), "wb") as output:
        output.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
        _write_samples(output, samples)


def _write_samples(output: wave.Wave_write, samples: np.ndarray) -> None:
    output.writeframesraw(np.rint(np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


def _local_voice_batch(input_file: Path) -> None:
    """Executes inside the pinned local runtime so its packages stay isolated."""
    os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", TRANSFORMERS_OFFLINE="1")
    import onnxruntime as ort
    from kokoro_onnx import Kokoro

    job = json.loads(input_file.read_text(encoding="utf-8"))
    model_home = Path(job["model_home"])
    model, voices = (_pin(model_home / name, digest) for name, digest in _MODEL_FILES.items())
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(model), sess_options=options, providers=["CPUExecutionProvider"]
    )
    engine = Kokoro.from_session(session, voices_path=str(voices))
    for task in job["tasks"]:
        voice, phrase = task["voice"], task["text"]
        audio, rate = engine.create(
            phrase,
            voice=voice,
            speed=1.0,
            lang="en-gb" if voice.startswith("b") else "en-us",
            sentence_pause=0.18,
            clause_pause=0.09,
        )
        if rate != VOICE_RATE or len(audio) < rate * 0.12 or not np.isfinite(audio).all():
            raise ValueError("Kokoro returned invalid dialogue audio.")
        peak = float(np.max(np.abs(audio)))
        rms = float(np.sqrt(np.mean(audio**2)))
        if rms < 0.005 or peak < 0.025:
            raise ValueError("Kokoro returned silent or unusably quiet dialogue.")
        _write_pcm(Path(task["file"]), audio * min(0.16 / rms, 0.84 / peak))


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _eleven_voice(task: dict, config: dict, ffmpeg: str) -> None:
    key = os.environ.get("ELEVENLABS_API_KEY")
    if config.get("allow_paid") is not True or not key:
        raise ValueError("ElevenLabs requires audio.allow_paid: true and an ELEVENLABS_API_KEY.")
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{task['voice']}?output_format=mp3_44100_128"
    request = Request(
        url,
        json.dumps({"text": task["text"], "model_id": config["elevenlabs_model"]}).encode(),
        {"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        method="POST",
    )
    try:
        with build_opener(_NoRedirect()).open(request, timeout=55) as response:
            if response.headers.get_content_type() not in {
                "audio/mpeg",
                "audio/mp3",
                "application/octet-stream",
            }:
                raise ValueError("ElevenLabs did not return the requested audio format.")
            content = response.read(8_000_001)
    except HTTPError as error:
        raise RuntimeError(f"ElevenLabs rejected the request (HTTP {error.code}).") from None
    except URLError:
        raise RuntimeError("The ElevenLabs speech service could not be reached.") from None
    if not 200 <= len(content) <= 8_000_000:
        raise ValueError("ElevenLabs returned incomplete or oversized audio.")
    file = Path(task["file"])
    raw = file.with_suffix(".mp3")
    raw.write_bytes(content)
    _run(
        [
            ffmpeg,
            "-v",
            "error",
            "-xerror",
            "-nostdin",
            "-y",
            "-i",
            str(raw),
            "-vn",
            "-ar",
            str(VOICE_RATE),
            "-ac",
            "1",
            "-c:a",
            "pcm_s16le",
            str(file),
        ]
    )


def _mouth_cues(executable: Path, wav: Path, phrase: str, samples: int) -> list[dict]:
    dialog = wav.with_suffix(".txt")
    cue_file = wav.with_suffix(".mouth.json")
    dialog.write_text(phrase + "\n", encoding="utf-8")
    _run(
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
        timeout=50,
    )
    payload = json.loads(cue_file.read_text(encoding="utf-8-sig"))
    duration = samples / VOICE_RATE
    if abs(float(payload["metadata"]["duration"]) - duration) > 0.06:
        raise ValueError("Rhubarb's audio timeline differs from the verified dialogue PCM.")
    cues = []
    previous = 0.0
    for cue in payload["mouthCues"]:
        start, end, shape = float(cue["start"]), min(float(cue["end"]), duration), cue["value"]
        if not 0 <= start < end + 0.001 or start < previous - 0.001 or shape not in MOUTH_SHAPES:
            raise ValueError("Rhubarb returned an invalid mouth cue.")
        if end > start:
            cues.append({"start": start, "end": end, "value": shape})
            previous = end
    if not any(cue["value"] != "X" for cue in cues):
        raise ValueError("Rhubarb found no readable speech in an expected dialogue line.")
    return cues


def _shot_plan(episode: dict) -> list[dict]:
    fps = episode["fps"]
    if type(fps) is not int or not 1 <= fps <= 120:
        raise ValueError("The episode fps must be an integer from 1 through 120.")
    shots = []
    frame = 0
    identifiers = set()
    for act in episode["acts"]:
        for scene in act["scenes"]:
            for shot in scene["shots"]:
                shot_id, span = shot["shot_id"], shot["duration_frames"]
                if (
                    not isinstance(shot_id, str)
                    or shot_id in identifiers
                    or type(span) is not int
                    or span < 1
                ):
                    raise ValueError(
                        "Each shot needs a unique identifier and a positive frame count."
                    )
                identifiers.add(shot_id)
                start = round(frame * SAMPLE_RATE / fps)
                frame += span
                end = round(frame * SAMPLE_RATE / fps)
                if end - start > SAMPLE_RATE * 25:
                    raise ValueError(
                        "The audio engine expects individual shots of at most 25 seconds."
                    )
                shots.append({"shot": shot, "start": start, "end": end})
    if not shots:
        raise ValueError("Cannot prepare audio for an empty episode.")
    return shots


def _voice_tasks(shots: list[dict], config: dict) -> dict[str, dict]:
    provider = config["voice_provider"]
    mapping = config.get("elevenlabs_voice_ids") or {}
    voices = {}
    tasks = {}
    for planned in shots:
        for line in planned["shot"]["dialogue_lines"]:
            character, voice, text = (
                line["character_id"],
                line["voice_id"],
                " ".join(line["text"].split()),
            )
            if not text or len(text) > 500:
                raise ValueError("Each dialogue line must contain up to 500 characters.")
            resolved = mapping.get(voice) if provider == "elevenlabs" else voice
            pattern = r"[A-Za-z0-9_-]{6,80}" if provider == "elevenlabs" else r"[ab][fm]_[a-z0-9_]+"
            if not isinstance(resolved, str) or not re.fullmatch(pattern, resolved):
                raise ValueError(f"Choose a valid {provider} voice for {character}.")
            if character in voices and voices[character] != resolved:
                raise ValueError(f"Voice changed between shots for {character}.")
            voices[character] = resolved
            ident = _hash_payload(
                {
                    "v": 1,
                    "provider": provider,
                    "voice": resolved,
                    "text": text,
                    "model": config.get("elevenlabs_model")
                    if provider == "elevenlabs"
                    else _MODEL_FILES,
                }
            )
            tasks.setdefault(ident, {"voice": resolved, "text": text})
            planned.setdefault("lines", []).append({**line, "text": text, "audio_id": ident})
    if not tasks:
        raise ValueError("The spoken cartoon requires at least one dialogue line.")
    if len(set(voices.values())) != len(voices):
        raise ValueError("Use a distinct voice for each speaking character.")
    return tasks


def _voices(tasks: dict, directory: Path, config: dict, ffmpeg: str) -> dict:
    directory.mkdir(parents=True, exist_ok=True)
    runtime = _runtime(config)
    rhubarb = _pin(runtime / "rhubarb" / "rhubarb.exe", _RHUBARB_SHA)
    ready = {}
    for ident in tasks:
        try:
            wav = directory / (ident + ".wav")
            metadata = json.loads((directory / (ident + ".json")).read_text(encoding="utf-8"))
            if (
                metadata["sha256"] == _hash_file(wav)
                and metadata["samples"] == _sample_count(wav)
                and metadata["cues"]
            ):
                ready[ident] = {**metadata, "file": wav}
        except (OSError, ValueError, KeyError, TypeError, wave.Error):
            continue
    if len(ready) == len(tasks):
        return ready
    with tempfile.TemporaryDirectory(prefix="speech-", dir=directory) as stage:
        temp = Path(stage)
        pending = {
            ident: {**task, "file": str(temp / (ident + ".wav"))}
            for ident, task in tasks.items()
            if ident not in ready
        }
        if config["voice_provider"] == "kokoro":
            python = runtime / "python" / "python.exe"
            if not python.is_file():
                raise ValueError(
                    "Local Kokoro Python is unavailable. Configure audio.runtime with your installed voice runtime."
                )
            job_file = temp / "voice-batch.json"
            job_file.write_text(
                json.dumps(
                    {"model_home": str(runtime / "models"), "tasks": list(pending.values())}
                ),
                encoding="utf-8",
            )
            _run(
                [str(python), str(Path(__file__).resolve()), "--local-voice-batch", str(job_file)],
                timeout=max(120, len(pending) * 22),
            )
        for index, (ident, task) in enumerate(pending.items()):
            if config["voice_provider"] == "elevenlabs":
                _eleven_voice(task, config, ffmpeg)
            wav = Path(task["file"])
            samples = _sample_count(wav)
            if not VOICE_RATE * 0.12 <= samples <= VOICE_RATE * 20:
                raise ValueError("A generated dialogue line has an unusable duration.")
            metadata = {
                "sha256": _hash_file(wav),
                "samples": samples,
                "cues": _mouth_cues(rhubarb, wav, task["text"], samples),
            }
            final = directory / wav.name
            receipt = temp / (ident + ".json")
            receipt.write_text(json.dumps(metadata), encoding="utf-8")
            wav.replace(final)
            receipt.replace(directory / receipt.name)
            ready[ident] = {**metadata, "file": final}
            if index % 15 == 0 or index == len(pending) - 1:
                print(f"Verified dialogue and mouth cues {index + 1}/{len(pending)}", flush=True)
    return ready


def _timed_dialogue(shots: list[dict], speech: dict, ffmpeg: str, directory: Path) -> list[dict]:
    """Lay out on the sample clock. Optional leads/tails can cross a picture cut."""
    clips = []
    previous = 0
    total = shots[-1]["end"]
    for shot_index, planned in enumerate(shots):
        lines = planned.get("lines", [])
        if not lines:
            continue
        lead = max(0, min(220, int(lines[0].get("prelap_ms", 0)))) * SAMPLE_RATE // 1000
        tail = max(0, min(220, int(lines[-1].get("postlap_ms", 0)))) * SAMPLE_RATE // 1000
        start = max(
            previous, planned["start"] - lead if lead else planned["start"] + SAMPLE_RATE // 5
        )
        end = min(total, planned["end"] + tail if tail else planned["end"] - SAMPLE_RATE // 12)
        gap = SAMPLE_RATE * 14 // 100
        required = sum(
            round(speech[line["audio_id"]]["samples"] * SAMPLE_RATE / VOICE_RATE) for line in lines
        )
        available = end - start - gap * (len(lines) - 1)
        tempo = max(1.0, (required + len(lines) * 384) / max(available, 1))
        if available <= 0 or tempo > 1.28:
            raise ValueError(
                f"Dialogue cannot fit shot {planned['shot']['shot_id']}. Shorten its dialogue or allow a longer shot."
            )
        for line_index, line in enumerate(lines):
            source = speech[line["audio_id"]]
            file = directory / f"shot-{shot_index:04d}-line-{line_index:03d}.wav"
            args = [ffmpeg, "-v", "error", "-xerror", "-nostdin", "-y", "-i", str(source["file"])]
            if tempo > 1:
                args += ["-af", f"atempo={tempo:.8f}"]
            _run([*args, "-ar", str(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", str(file)])
            length = _sample_count(file, SAMPLE_RATE)
            if start + length > end:
                raise ValueError(
                    f"Verified speech exceeded its allowed timing window in {planned['shot']['shot_id']}."
                )
            scale = length / (source["samples"] / VOICE_RATE)
            cues = [
                {
                    "start": start + round(cue["start"] * scale),
                    "end": min(start + length, start + round(cue["end"] * scale)),
                    "value": cue["value"],
                }
                for cue in source["cues"]
            ]
            clips.append(
                {
                    "character_id": line["character_id"],
                    "voice_id": line["voice_id"],
                    "text": line["text"],
                    "start": start,
                    "end": start + length,
                    "cues": cues,
                    "file": file,
                }
            )
            previous = start + length
            start = previous + gap
    return clips


def _local_lines(planned: dict, clips: list[dict]) -> list[dict]:
    start, end = planned["start"], planned["end"]
    visible = planned["shot"]["characters_present"]
    return [
        {
            "character_id": clip["character_id"],
            "voice_id": clip["voice_id"],
            "text": clip["text"],
            "start": (max(clip["start"], start) - start) / SAMPLE_RATE,
            "end": (min(clip["end"], end) - start) / SAMPLE_RATE,
            "cues": [
                {
                    "start": (max(cue["start"], start) - start) / SAMPLE_RATE,
                    "end": (min(cue["end"], end) - start) / SAMPLE_RATE,
                    "value": cue["value"],
                }
                for cue in clip["cues"]
                if max(cue["start"], start) < min(cue["end"], end)
            ],
        }
        for clip in clips
        if clip["character_id"] in visible and clip["start"] < end and clip["end"] > start
    ]


def _stereo(samples: np.ndarray, pan: float = 0.0) -> np.ndarray:
    a = (pan + 1) * math.pi / 4
    return np.column_stack((samples * math.cos(a), samples * math.sin(a))).astype(np.float32)


def _tone(frequency, time):
    return np.sin(2 * np.pi * frequency * time)


def _melody(time: np.ndarray) -> np.ndarray:
    """Original, gentle chamber-music motif, driven by absolute episode time."""
    stereo = np.zeros((time.size, 2), dtype=np.float32)
    beat = 0.56
    chords = ((48, 55, 59, 62), (45, 52, 55, 60), (41, 48, 52, 55), (43, 50, 55, 59))
    first = math.floor(float(time[0]) / beat) - 5
    last = math.ceil(float(time[-1]) / beat)
    for tick in range(max(0, first), last + 1):
        chord = chords[(tick // 4) % len(chords)]
        local = time - tick * beat
        audible = (local >= 0) & (local < (2.55 if tick % 4 == 0 else 1.30))
        t = local[audible]
        f = 440 * (2 ** ((chord[tick % 4] + 12 - 69) / 12))
        env = np.minimum(t * 48, 1) * np.exp(-3.6 * t)
        pulse = (
            0.030 * _tone(f, t) + 0.008 * _tone(2.006 * f, t) + 0.003 * _tone(3.01 * f, t)
        ) * env
        stereo[audible] += _stereo(pulse, 0.30 if tick % 2 else -0.33)
        if tick % 4 == 0:
            bed = np.zeros(t.size, dtype=np.float32)
            envelope = np.minimum(t * 4.5, 1) * np.clip((2.55 - t) * 1.6, 0, 1)
            for note in chord[:3]:
                frequency = 440 * (2 ** ((note - 69) / 12))
                bed += 0.014 * _tone(frequency, t) + 0.002 * _tone(frequency * 2.001, t)
            stereo[audible] += _stereo(bed * envelope, -0.06)
    return stereo


def _effects(cues: list, duration: int, seed: int) -> np.ndarray:
    events = np.zeros((duration, 2), dtype=np.float32)
    rng = np.random.default_rng(seed)
    for index, cue in enumerate(cues):
        name = (cue if isinstance(cue, str) else str(cue.get("name", ""))).lower()
        if not name:
            continue
        fraction = (0.19, 0.40, 0.68, 0.81)[index % 4]
        if isinstance(cue, dict) and type(cue.get("at_seconds")) in {int, float}:
            fraction = min(0.96, max(0.0, cue["at_seconds"] * SAMPLE_RATE / duration))
        start = int(duration * fraction)
        length = min(int(0.65 * SAMPLE_RATE), duration - start)
        t = np.arange(length, dtype=np.float32) / SAMPLE_RATE
        if "foot" in name or "step" in name or "tap" in name:
            tone = 0.08 * _tone(74 * (1 - 0.23 * t), t) * np.exp(-30 * t) + 0.035 * rng.uniform(
                -1, 1, length
            ) * np.exp(-38 * t)
        elif "door" in name or "creak" in name:
            tone = (
                0.045
                * (_tone(180 + 160 * t, t) + 0.44 * _tone(300 + 220 * t, t))
                * np.sin(np.pi * np.minimum(t / 0.4, 1)) ** 2
            )
        elif "wind" in name or "whoosh" in name or "slide" in name:
            noise = np.convolve(rng.uniform(-1, 1, length), np.ones(24) / 24, mode="same")[:length]
            tone = 0.08 * noise * np.sin(np.pi * np.minimum(t / 0.49, 1)) ** 2
        else:
            tone = (
                0.048
                * (_tone(372 + 130 * t, t) + 0.42 * _tone(720 + 120 * t, t))
                * np.exp(-7.5 * t)
            )
        tone *= np.minimum(t * 130, 1) * np.clip((length / SAMPLE_RATE - t) * 55, 0, 1)
        events[start : start + length] += _stereo(tone, -0.34 if index % 2 else 0.28)
    return events


def _write_stems(shots: list[dict], clips: list[dict], directory: Path) -> dict:
    stems = {
        name: directory / (name + ".wav") for name in ("dialogue", "foley", "score", "duck-control")
    }
    total = shots[-1]["end"]
    duck = 10 ** (-12 / 20)
    attack = round(0.08 * SAMPLE_RATE)
    release = round(0.25 * SAMPLE_RATE)
    with ExitStack() as stack:
        waves = {
            name: stack.enter_context(wave.open(str(path), "wb")) for name, path in stems.items()
        }
        for wav in waves.values():
            wav.setparams((2, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        for index, planned in enumerate(shots):
            start, end = planned["start"], planned["end"]
            offsets = np.arange(start, end, dtype=np.int64)
            dialogue = np.zeros(end - start, dtype=np.float32)
            control = np.ones(end - start, dtype=np.float32)
            for clip in clips:
                if clip["start"] - attack >= end or clip["end"] + release <= start:
                    continue
                left, right = max(start, clip["start"]), min(end, clip["end"])
                if right > left:
                    with wave.open(str(clip["file"]), "rb") as wav:
                        wav.setpos(left - clip["start"])
                        samples = np.frombuffer(wav.readframes(right - left), dtype="<i2")
                    dialogue[left - start : right - start] += samples.astype(np.float32) / 32768
                envelope = np.maximum(
                    np.clip((clip["start"] - offsets) / attack, 0, 1),
                    np.clip((offsets - clip["end"]) / release, 0, 1),
                )
                control = np.minimum(control, duck + (1 - duck) * envelope)
            time = offsets / SAMPLE_RATE
            # Clocked score continues between picture cuts. Smooth program head and tail.
            score = (
                _melody(time)
                * np.minimum(
                    np.clip(time / 0.7, 0, 1),
                    np.clip((total - offsets) / (0.85 * SAMPLE_RATE), 0, 1),
                )[:, None]
            )
            mood = str(planned["shot"].get("music_mood", "")).lower()
            if any(word in mood for word in ("tense", "mystery", "suspense")):
                score *= 0.86
            effects = _effects(planned["shot"].get("sfx_cues", []), end - start, index)
            _write_samples(waves["dialogue"], _stereo(dialogue))
            _write_samples(waves["foley"], effects)
            _write_samples(waves["score"], score)
            _write_samples(waves["duck-control"], np.column_stack((control, control)))
    if any(_sample_count(file, SAMPLE_RATE, 2) != total for file in stems.values()):
        raise ValueError("An audio stem does not match the picture clock.")
    return stems


def _loudness(file: Path, ffmpeg: str) -> dict:
    command = [
        ffmpeg,
        "-hide_banner",
        "-nostdin",
        "-i",
        str(file),
        "-af",
        "loudnorm=I=-14:TP=-1.5:LRA=7:print_format=json",
        "-f",
        "null",
        "-",
    ]
    log = _run(command).stderr
    start, end = log.rfind("{"), log.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("FFmpeg did not provide a readable loudness measurement.")
    values = json.loads(log[start : end + 1])
    fields = ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")
    result = {field: float(values[field]) for field in fields}
    if not all(map(math.isfinite, result.values())):
        raise ValueError("FFmpeg loudness verification found a silent or invalid track.")
    return result


def _master(stems: dict, directory: Path, ffmpeg: str, total: int) -> tuple[Path, dict]:
    base = [ffmpeg, "-hide_banner", "-nostdin", "-v", "error", "-xerror", "-y"]
    premaster = directory / "premaster.wav"
    output = directory / "master.wav"
    graph = (
        "[0:a]highpass=f=75,lowpass=f=10500,acompressor=threshold=0.10:ratio=2.3:attack=15:release=92[d];"
        "[1:a]volume=0.72[f];[2:a][3:a]amultiply[ducked];"
        "[d][f][ducked]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.89:level=0:latency=1[out]"
    )
    args = [
        arg
        for name in ("dialogue", "foley", "score", "duck-control")
        for arg in ("-i", str(stems[name]))
    ]
    _run(
        [
            *base,
            *args,
            "-filter_complex_threads",
            "2",
            "-filter_complex",
            graph,
            "-map",
            "[out]",
            "-c:a",
            "pcm_s24le",
            str(premaster),
        ]
    )
    measured = _loudness(premaster, ffmpeg)
    loudnorm = (
        f"loudnorm=I=-14:TP=-1.5:LRA=7:linear=true:measured_I={measured['input_i']}:"
        f"measured_TP={measured['input_tp']}:measured_LRA={measured['input_lra']}:"
        f"measured_thresh={measured['input_thresh']}:offset={measured['target_offset']},"
        f"aresample={SAMPLE_RATE},apad,atrim=end_sample={total}"
    )
    _run([*base, "-i", str(premaster), "-af", loudnorm, "-c:a", "pcm_s24le", str(output)])
    if _sample_count(output, SAMPLE_RATE, 2) != total:
        raise ValueError("The audio master changed the verified episode sample count.")
    after = _loudness(output, ffmpeg)
    if abs(after["input_i"] + 14) > 0.7 or after["input_tp"] > -1.0:
        raise ValueError(
            f"Master missed the loudness profile: {after['input_i']} LUFS, {after['input_tp']} dBTP."
        )
    return output, {
        "integrated_lufs": after["input_i"],
        "true_peak_dbtp": after["input_tp"],
        "target_lufs": -14,
        "maximum_score_duck_db": 12,
        "sample_rate": SAMPLE_RATE,
        "duration_samples": total,
    }


def prepare_audio(
    episode: dict, character_bible: dict, directory: Path, tools: dict, config: dict
) -> dict:
    """Create local animation cues and a verified, exact-length stereo master."""
    del character_bible  # Dialogue voice IDs are part of the validated screenplay.
    audio = config.get("audio", config)
    settings = {
        **audio,
        "voice_provider": audio.get("voice_provider", audio.get("backend", "kokoro")),
        "elevenlabs_model": audio.get("elevenlabs_model", "eleven_multilingual_v2"),
    }
    if settings["voice_provider"] not in {"kokoro", "elevenlabs"}:
        raise ValueError("Choose the Kokoro or ElevenLabs audio provider.")
    ffmpeg = str(tools.get("ffmpeg") or shutil.which("ffmpeg") or "")
    if not ffmpeg:
        raise ValueError("Install FFmpeg or provide its path in the tool configuration.")
    directory = Path(directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    shots = _shot_plan(episode)
    tasks = _voice_tasks(shots, settings)
    speech = _voices(tasks, directory / "speech", settings, ffmpeg)
    with tempfile.TemporaryDirectory(prefix="audio-stage-", dir=directory) as stage:
        temp = Path(stage)
        clips = _timed_dialogue(shots, speech, ffmpeg, temp)
        stems = _write_stems(shots, clips, temp)
        output, measure = _master(stems, temp, ffmpeg, shots[-1]["end"])
        delivery = {
            name: str(directory / file.name)
            for name, file in stems.items()
            if name != "duck-control"
        }
        report = {
            "master": str(directory / output.name),
            "stems": delivery,
            "shots": {
                planned["shot"]["shot_id"]: {"lines": _local_lines(planned, clips)}
                for planned in shots
            },
            "measurement": measure,
            "voice_provider": settings["voice_provider"],
            "lip_sync": "Rhubarb Lip Sync / PocketSphinx",
            "master_sha256": _hash_file(output),
        }
        receipt = temp / "audio-receipt.json"
        receipt.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        for name, path in delivery.items():
            stems[name].replace(path)
        output.replace(report["master"])
        receipt.replace(directory / receipt.name)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Internal Kokoro worker for Cartoon Studio.")
    parser.add_argument("--local-voice-batch", required=True, type=Path)
    _local_voice_batch(parser.parse_args().local_voice_batch)
