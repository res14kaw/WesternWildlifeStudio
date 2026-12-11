"""Verify a completed Studio render before any upload can use it."""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import platform
import re
import shutil
import subprocess
import sys
from array import array
from fractions import Fraction
from pathlib import Path
from typing import Any

COMPOSITIONS = {
    "WildlifeShort": ("short", "wildlife_youtube", 1080, 1920),
    "WildlifeLoop": ("long", "wildlife_youtube", 1920, 1080),
    "UniversalShort": ("short", "universal_studio", 1080, 1920),
    "UniversalVideo": ("long", "universal_studio", 1920, 1080),
    "KidsStory": ("long", "kids_story", 1920, 1080),
}
FRAME_RATE = 30
BROADCAST_FRAME_RATE = 60
UNIVERSAL_PROFILES = {
    "universal-broadcast-v1": BROADCAST_FRAME_RATE,
    "universal-cinematic-v1": FRAME_RATE,
}
POLICY_VERSION = 7
VISUAL_REVIEW_VERSIONS = {1, 2}
BLACK_HOLD_SECONDS = 0.5
MAX_VISUAL_CUT_SECONDS = 4
# Reframed sub-cuts of one asset are distinct verified cuts when their camera
# move differs (wide / close-up-crop / slow pan-left / slow pan-right).
# "slow-zoom-in" is retained as a legacy alias for older render receipts.
KEN_BURNS_MOVES = {"wide", "close-up-crop", "slow-zoom-in", "pan-left", "pan-right"}
SILENCE_LEVEL_DB = -55
MAX_TRUE_PEAK_DBTP = -0.1
SPEECH_RATE = 4000


def tool_path(name: str, root: Path, override: str | None = None) -> str | None:
    configured = override or os.environ.get(f"WWS_{name.upper()}")
    if configured:
        return shutil.which(configured)

    extension = ".exe" if os.name == "nt" else ""
    executable = name + extension
    appdata = os.environ.get("LOCALAPPDATA")
    if os.name == "nt" and appdata:
        tools = Path(appdata) / "WesternWildlifeStudio" / "tools"
        for install in sorted(tools.glob("ffmpeg-*-essentials_build"), reverse=True):
            candidate = install / "bin" / executable
            if candidate.is_file():
                return str(candidate)

    if name == "ffmpeg":
        bundled = root / "node_modules" / "ffmpeg-static" / executable
    else:
        machine = platform.machine().lower()
        arch = {"amd64": "x64", "x86_64": "x64", "x86": "ia32", "aarch64": "arm64"}.get(
            machine, machine
        )
        bundled = (
            root / "node_modules" / "ffprobe-static" / "bin" / sys.platform / arch / executable
        )
    return str(bundled) if bundled.is_file() else shutil.which(name)


def run_media(args: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )


def sha256(file: Path) -> str:
    with file.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    obj: dict[str, Any] = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate JSON property")
        obj[key] = value
    return obj


def positive_duration(value: Any) -> float:
    if type(value) not in (int, float, str):
        raise ValueError("invalid duration")
    duration = float(value)
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("invalid duration")
    return duration


def load_receipt(receipt: Path) -> dict[str, Any]:
    with receipt.open("rb") as source:
        data = source.read(4 * 1024 * 1024 + 1)
    if len(data) > 4 * 1024 * 1024:
        raise ValueError("receipt is too large")
    proof = json.loads(data, object_pairs_hook=unique_object)
    if not isinstance(proof, dict):
        raise ValueError("receipt must be an object")
    return proof


def render_identity(proof: dict[str, Any]) -> tuple[str, str, int, int, int, float, int]:
    identity = proof.get("compositionId")
    if not isinstance(identity, str) or identity not in COMPOSITIONS:
        raise ValueError("unknown composition")
    format_name, mode, width, height = COMPOSITIONS[identity]
    # Wildlife receipts from the original renderer predate the productionMode field.
    actual_mode = proof.get("productionMode", "wildlife_youtube")
    declared_hash = proof.get("sha256")
    frames = proof.get("videoFrames")
    fps = proof.get("frameRate")
    profile = proof.get("renderProfile")
    if profile is not None and (
        not isinstance(profile, str)
        or profile not in UNIVERSAL_PROFILES
        or mode != "universal_studio"
    ):
        raise ValueError("unknown Universal render profile")
    expected_fps = UNIVERSAL_PROFILES[profile] if profile is not None else FRAME_RATE
    length = positive_duration(proof.get("actualDuration"))
    if (
        not isinstance(declared_hash, str)
        or not re.fullmatch(r"[0-9a-fA-F]{64}", declared_hash)
        or proof.get("format") != format_name
        or actual_mode != mode
        or type(fps) is not int
        or fps != expected_fps
        or (proof.get("width"), proof.get("height")) != (width, height)
        or proof.get("fullDecode") is not True
        or type(frames) is not int
        or frames <= 0
        or not math.isclose(length * fps, frames, rel_tol=0, abs_tol=0.04)
    ):
        raise ValueError("receipt has inconsistent identity or measurements")
    return declared_hash.lower(), identity, width, height, frames, length, fps


def verify_visual_cuts(proof: dict[str, Any], frames: int, fps: int) -> tuple[int, float]:
    cuts = proof["visualCuts"]
    if not isinstance(cuts, list) or not 1 <= len(cuts) <= frames:
        raise ValueError("The rendered timeline has no verified visual cuts.")
    end = 0
    longest = 0
    previous = None
    requires_files = proof.get("visualReviewVersion") == 2
    seen_scenes: set[str] = set()
    for cut in cuts:
        if not isinstance(cut, dict):
            raise ValueError("Invalid visual cut.")
        start, stop = cut.get("startFrame"), cut.get("endFrameExclusive")
        kind, identity = cut.get("kind"), cut.get("signature")
        scene = cut.get("sceneId")
        asset, offset = cut.get("assetSha256"), cut.get("sourceStartSeconds")
        source_frame, source_end = cut.get("sourceStartFrame"), cut.get("sourceEndSeconds")
        if (
            type(start) is not int
            or type(stop) is not int
            or start != end
            or not start < stop <= frames
            or stop - start > MAX_VISUAL_CUT_SECONDS * fps
            or not isinstance(scene, str)
            or not scene.strip()
            or not isinstance(identity, str)
            or len(identity) > 120
        ):
            raise ValueError(
                "Cuts must cover the timeline without holding a visual over four seconds."
            )
        if requires_files:
            if scene.strip() in seen_scenes:
                raise ValueError("Each cut must have a unique scene ID.")
            seen_scenes.add(scene.strip())
            if asset is None:
                raise ValueError("Each cut must identify its verified local media file.")
        if asset is not None and (
            not isinstance(asset, str) or not re.fullmatch(r"[a-f0-9]{64}", asset)
        ):
            raise ValueError("An invalid asset SHA-256 was recorded.")
        if kind == "clip":
            if (
                asset is None
                or type(source_frame) is not int
                or source_frame < 0
                or identity != f"clip:{asset}@{source_frame}"
                or type(offset) not in (int, float)
                or not math.isfinite(offset)
                or offset < 0
                or not math.isclose(source_frame / fps, offset, rel_tol=0, abs_tol=0.001)
                or type(source_end) not in (int, float)
                or not math.isfinite(source_end)
                or source_end <= offset
            ):
                raise ValueError(
                    "A clip cut must identify its verified source and starting offset."
                )
            key = (kind, asset, source_frame)
        elif kind == "photo":
            camera = ""
            base_identity = identity
            if "#" in identity:
                base_identity, _, camera = identity.partition("#")
                if camera not in KEN_BURNS_MOVES:
                    raise ValueError("A photograph cut has an unknown camera move.")
            if (
                asset is None
                or base_identity != "photo:" + asset
                or any(item is not None for item in (offset, source_frame, source_end))
            ):
                raise ValueError("A photograph cut must identify its verified source.")
            key = ("still", asset, camera)
        elif kind in ("illustration", "diagram"):
            match = re.fullmatch(rf"{kind}:([a-f0-9]{{64}})(?:#([a-z-]+))?", identity)
            if (
                any(item is not None for item in (offset, source_frame, source_end))
                or not match
                or (match.group(2) and match.group(2) not in KEN_BURNS_MOVES)
            ):
                raise ValueError("Illustration cuts must identify their actual image or artwork.")
            if asset is not None and match.group(1) != asset:
                raise ValueError("The illustration identity differs from its image SHA-256.")
            key = ("still", match.group(1), match.group(2) or "")
        else:
            raise ValueError("Unknown visual cut type.")
        if key == previous:
            raise ValueError("Two consecutive cuts repeat the same visual.")
        previous = key
        longest = max(longest, stop - start)
        end = stop
    if end != frames:
        raise ValueError("The cuts do not span all rendered frames.")
    return len(cuts), longest / fps


def speech_pcm(ffmpeg: str, filename: Path, container: str, *, bandpass: bool = True) -> array:
    proc = subprocess.run(
        [
            ffmpeg,
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "file",
            "-f",
            container,
            "-i",
            str(filename),
            "-map",
            "0:a:0",
            *(["-af", "highpass=f=150,lowpass=f=1700"] if bandpass else []),
            "-ac",
            "1",
            "-ar",
            str(SPEECH_RATE),
            "-f",
            "s16le",
            "-",
        ],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=120,
        check=False,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    if proc.returncode or not proc.stdout or len(proc.stdout) % 2:
        raise ValueError("The speech samples could not be decoded.")
    samples = array("h", proc.stdout)
    if sys.byteorder == "big":
        samples.byteswap()
    return samples


def has_varying_waveform(source: array) -> bool:
    active_energy = varied_energy = 0
    for offset in range(0, len(source) - 399, 400):
        left = source[offset : offset + 398]
        center = source[offset + 1 : offset + 399]
        right = source[offset + 2 : offset + 400]
        center_energy = sum(value * value for value in center)
        if center_energy < 65**2 * len(center):
            continue
        sums = [a + b for a, b in zip(left, right, strict=True)]
        neighboring = sum(value * value for value in sums)
        projection = sum(a * b for a, b in zip(center, sums, strict=True))
        active_energy += center_energy
        if neighboring and 1 - projection**2 / (center_energy * neighboring) > 0.0004:
            varied_energy += center_energy
    return active_energy > 0 and varied_energy >= 0.22 * active_energy


def spoken_cue_score(stem: array, encoded: array, start_ms: float, duration_ms: float) -> float:
    start = round((start_ms + min(100.0, duration_ms / 8)) * SPEECH_RATE / 1000)
    length = min(round(duration_ms * SPEECH_RATE / 1000 * 0.76), 9600)
    source = stem[start : start + length]
    if len(source) < 600 or not has_varying_waveform(source):
        return 0.0
    energy = sum(value * value for value in source)
    best = 0.0
    for shift in (0, -1, 1, -2, 2, -4, 4, -8, 8):
        offset = start + shift
        comparison = encoded[offset : offset + len(source)]
        mixed_energy = sum(value * value for value in comparison)
        if len(comparison) != len(source) or mixed_energy < 65**2 * len(source):
            continue
        score = sum(a * b for a, b in zip(source, comparison, strict=True))
        best = max(best, score / math.sqrt(energy * mixed_energy))
    return best


def verify_encoded_narration(
    ffmpeg: str, video: Path, receipt: Path, proof: dict[str, Any], duration: float
) -> tuple[int, float]:
    generated = proof["generatedMedia"]
    audio = generated["audio"]
    voice = audio["voiceover"]
    scenes = generated["plan"]["scenes"]
    cues = audio["sceneTimings"]
    if (
        type(cues) is not list
        or type(scenes) is not list
        or not 1 <= len(cues) == len(scenes) <= 600
        or voice["file"] != "narration.wav"
        or audio["narration"] is not True
        or voice["provider"]
        not in {
            "edge-tts",
            "windows-sapi",
            "macos-say",
            "espeak-ng",
            "kokoro",
            "owner-recording",
        }
    ):
        raise ValueError("The render did not record verified speech for every scene.")
    stem = (receipt.resolve(strict=True).parent / "narration.wav").resolve(strict=True)
    if (
        stem.parent != receipt.resolve().parent
        or stem == video
        or not 10_000 < stem.stat().st_size == voice["bytes"] <= 350 * 1024 * 1024
        or not hmac.compare_digest(sha256(stem), voice["sha256"])
    ):
        raise ValueError("The narration stem does not match the render receipt.")
    reference = speech_pcm(ffmpeg, stem, "wav")
    encoded = speech_pcm(ffmpeg, video, "mov")
    scores = []
    previous_end = 0.0
    for scene, cue in zip(scenes, cues, strict=True):
        planned = next(
            (
                scene[field]
                for field in ("narrationText", "narration", "caption", "heading")
                if scene.get(field) is not None
            ),
            "",
        )
        if not str(planned).strip() and cue.get("voiceDurationMs") == 0:
            continue
        start = positive_duration(cue["voiceStartMs"])
        length = positive_duration(cue["voiceDurationMs"])
        if start < previous_end or start + length > duration * 1000 + 2 or length > 120_000:
            raise ValueError("A speech cue is outside the render timeline.")
        scores.append(spoken_cue_score(reference, encoded, start, length))
        previous_end = start + length
    if not scores or len(scores) != voice["verifiedCues"]:
        raise ValueError("The reported number of narrated beats is incorrect.")
    return len(scores), min(scores)


def kids_dialogue_cues(proof: dict[str, Any], frames: int, fps: int) -> list[tuple[float, float]]:
    timeline = proof["kidsTimeline"]
    scenes = timeline["scenes"]
    if (
        type(proof.get("kidsStoryVerification")) is not int
        or proof["kidsStoryVerification"] != 1
        or timeline["durationInFrames"] != frames
        or timeline["format"] != {"width": 1920, "height": 1080, "fps": fps}
        or not isinstance(scenes, list)
        or not 1 <= len(scenes) <= 80
    ):
        raise ValueError("The Kids Story animation timeline does not match the Remotion export.")
    cues = []
    speakers = set()
    scene_ids = set()
    end_frame = 0
    for scene in scenes:
        start = scene["startFrame"]
        duration = scene["durationInFrames"]
        identifier = scene["id"]
        lines = scene["lines"]
        if (
            type(start) is not int
            or start != end_frame
            or type(duration) is not int
            or not 0 < duration <= frames - start
            or not isinstance(identifier, str)
            or not identifier
            or identifier in scene_ids
            or not isinstance(lines, list)
            or not 1 <= len(lines) <= 18
        ):
            raise ValueError("The Kids Story timeline has overlapping or missing scenes.")
        scene_ids.add(identifier)
        end_frame = start + duration
        prior_dialogue_end = 0
        for line in lines:
            speaker = line["speaker"]
            offset = line["fromFrame"]
            spoken = line["spokenFrames"]
            seconds = positive_duration(line["durationSeconds"])
            mouth = line["mouthCues"]
            if (
                speaker not in {"pip", "luma"}
                or not isinstance(line["text"], str)
                or not line["text"].strip()
                or type(spoken) is not int
                or spoken != math.ceil(seconds * fps)
                or type(offset) is not int
                or offset < prior_dialogue_end
                or offset + spoken > duration
                or not isinstance(mouth, list)
                or not 2 <= len(mouth) <= 500
            ):
                raise ValueError("A Kids Story dialogue line is missing or outside its scene.")
            cue_end = 0.0
            visible_motion = False
            for cue in mouth:
                opens = float(cue["start"])
                closes = positive_duration(cue["end"])
                mouth_shape = cue["value"]
                if (
                    not isinstance(mouth_shape, str)
                    or mouth_shape not in {"A", "B", "C", "D", "E", "F", "G", "H", "X"}
                    or not math.isclose(opens, cue_end, abs_tol=0.02)
                    or not opens < closes <= seconds + 0.04
                ):
                    raise ValueError("A Kids Story lip-sync cue is outside the spoken line.")
                visible_motion |= mouth_shape != "X"
                cue_end = closes
            if not visible_motion or not math.isclose(cue_end, seconds, abs_tol=0.06):
                raise ValueError("A Kids Story dialogue line has no usable animated mouth cues.")
            cues.append(((start + offset) * 1000 / fps, seconds * 1000))
            prior_dialogue_end = offset + spoken
            speakers.add(speaker)
    if end_frame != frames or speakers != {"pip", "luma"}:
        raise ValueError("Kids Story must cover the complete video with both characters' dialogue.")
    return cues


def verify_kids_dialogue(
    ffmpeg: str, video: Path, receipt: Path, proof: dict[str, Any], frames: int, fps: int
) -> tuple[int, float]:
    cues = kids_dialogue_cues(proof, frames, fps)
    details = proof["kidsAudio"]
    voice = details["voiceEngine"]
    lip_sync = details["lipSync"]
    stem_record = details["voiceStem"]
    if (
        voice["name"] != "Kokoro-82M (kokoro-onnx)"
        or not lip_sync["engine"].lower().startswith("rhubarb")
        or lip_sync["recognizer"] != "pocketSphinx"
        or any(
            not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
            for digest in [
                voice["modelSha256"],
                voice["voicesSha256"],
                lip_sync["binarySha256"],
                stem_record["sha256"],
            ]
        )
        or stem_record["file"] != "dialogue.wav"
    ):
        raise ValueError("Kids Story needs verified local Kokoro voices and Rhubarb mouth timing.")
    directory = receipt.resolve(strict=True).parent
    stem = (directory / "dialogue.wav").resolve(strict=True)
    if (
        stem.parent != directory
        or stem == video
        or not 10_000 < stem.stat().st_size == stem_record["bytes"] <= 350 * 1024 * 1024
        or not hmac.compare_digest(sha256(stem), stem_record["sha256"])
    ):
        raise ValueError("The Kids Story dialogue stem does not match its render receipt.")
    reference = speech_pcm(ffmpeg, stem, "wav")
    encoded = speech_pcm(ffmpeg, video, "mov")
    if abs(len(reference) - frames * SPEECH_RATE / fps) > SPEECH_RATE / fps:
        raise ValueError("The Kids Story dialogue stem does not cover its exact timeline.")
    return len(cues), min(
        spoken_cue_score(reference, encoded, start, length) for start, length in cues
    )


def inspect_streams(
    ffprobe: str,
    video: Path,
    width: int,
    height: int,
    frames: int,
    length: float,
    fps: int,
    *,
    broadcast: bool = False,
    kids: bool = False,
) -> tuple[int, int, float]:
    result = run_media(
        [
            ffprobe,
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-f",
            "mov",
            "-show_entries",
            "format=duration:stream=index,codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,nb_frames,duration:stream_disposition=attached_pic",
            "-of",
            "json",
            str(video),
        ],
        timeout=30,
    )
    if result.returncode:
        raise ValueError("invalid MP4")
    data = json.loads(result.stdout)
    video_tracks = [
        track
        for track in data.get("streams", [])
        if track.get("codec_type") == "video"
        and not track.get("disposition", {}).get("attached_pic")
    ]
    audio_tracks = [
        track for track in data.get("streams", []) if track.get("codec_type") == "audio"
    ]
    if len(video_tracks) != 1 or len(audio_tracks) != 1:
        raise ValueError("expected one video and one audio stream")
    picture, sound = video_tracks[0], audio_tracks[0]
    actual_duration = positive_duration(data.get("format", {}).get("duration"))
    sound_length = positive_duration(sound.get("duration"))
    picture_length = positive_duration(picture.get("duration"))
    container_tolerance = 1024 / 48000 + 0.001 if broadcast else 0.001
    # FFprobe reports full-range 4:2:0 from the Kids Story JPEG path as yuvj420p.
    expected_color = picture.get("pix_fmt") == "yuv420p" or (
        kids and picture.get("pix_fmt") == "yuvj420p"
    )
    if (
        picture.get("codec_name") != "h264"
        or sound.get("codec_name") != "aac"
        or (picture.get("width"), picture.get("height")) != (width, height)
        or Fraction(picture.get("avg_frame_rate", "0")) != fps
        or (broadcast and not expected_color)
        or int(picture.get("nb_frames", 0)) != frames
        or not math.isclose(actual_duration, length, rel_tol=0, abs_tol=container_tolerance)
        or not math.isclose(picture_length, length, rel_tol=0, abs_tol=0.001)
        or not math.isclose(sound_length, length, rel_tol=0, abs_tol=0.15)
    ):
        raise ValueError("streams do not match the render receipt")
    return int(picture["index"]), int(sound["index"]), sound_length


def scan_media(
    ffmpeg: str,
    video: Path,
    video_index: int,
    audio_index: int,
    *,
    black_hold_seconds: float = BLACK_HOLD_SECONDS,
) -> tuple[int, list[tuple[float, float]], list[float], float, float]:
    scanned = run_media(
        [
            ffmpeg,
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "info",
            "-xerror",
            "-nostats",
            "-progress",
            "pipe:1",
            "-protocol_whitelist",
            "file",
            "-f",
            "mov",
            "-threads",
            "2",
            "-i",
            str(video),
            "-map",
            f"0:{video_index}",
            "-map",
            f"0:{audio_index}",
            "-vf",
            f"blackdetect=d={black_hold_seconds}:pic_th=0.985:pix_th=0.055",
            "-af",
            f"silencedetect=n={SILENCE_LEVEL_DB}dB:d=0.15,"
            "astats=measure_perchannel=none:measure_overall=RMS_level,ebur128=peak=true:framelog=verbose",
            "-fps_mode",
            "passthrough",
            "-f",
            "null",
            "-",
        ],
        timeout=480,
    )
    if scanned.returncode or "progress=end" not in scanned.stdout:
        raise ValueError("full media decode failed")
    counts = re.findall(r"(?m)^frame=\s*(\d+)\s*$", scanned.stdout)
    rms_levels = re.findall(r"\bRMS level dB:\s*(-inf|-?\d+(?:\.\d+)?)", scanned.stderr)
    true_peaks = re.findall(r"True peak:\s+Peak:\s*(-inf|-?\d+(?:\.\d+)?)\s+dBFS", scanned.stderr)
    if not counts or not rms_levels or not true_peaks:
        raise ValueError("decode measurements are incomplete")
    # FFmpeg reports the interval and emits the last silence interval when flushing the filter.
    black_holds = [
        (float(start), float(end))
        for start, end in re.findall(r"black_start:([\d.]+)\s+black_end:([\d.]+)", scanned.stderr)
    ]
    silences = [
        float(value) for value in re.findall(r"silence_duration:\s*([\d.]+)", scanned.stderr)
    ]
    return int(counts[-1]), black_holds, silences, float(rms_levels[-1]), float(true_peaks[-1])


def check_timed_breaks(
    proof: dict[str, Any], frames: int, fps: int, observed: list[tuple[float, float]]
) -> int:
    breaks = proof.get("timedBreaks")
    audio = proof.get("generatedMedia", {}).get("audio", {})
    if (
        not isinstance(breaks, list)
        or not 1 <= len(breaks) <= 32
        or audio.get("timedBreaks") != breaks
    ):
        raise ValueError("The timed fades do not match the prepared soundtrack.")
    if len(observed) != len(breaks):
        raise ValueError("Detected black frames differ from the declared timed fades.")
    previous = 0
    for item, (black_start, black_end) in zip(breaks, observed):
        start, hold_start, hold_end, end = (
            item.get(key)
            for key in (
                "startFrame",
                "blackStartFrame",
                "blackEndFrame",
                "endFrame",
            )
        )
        if (
            any(type(value) is not int for value in (start, hold_start, hold_end, end))
            or not previous <= start < hold_start < hold_end < end <= frames
            or hold_start % fps
            or black_start < start / fps
            or black_start > (hold_start + 1) / fps
            or black_end < (hold_end - 1) / fps
            or black_end > end / fps
        ):
            raise ValueError("Detected black frames fall outside an authorized timed fade.")
        fade, hold = hold_start - start, hold_end - hold_start
        if fade != end - hold_end or not (
            (fade == fps // 2 and hold == math.floor(fps * 0.15 + 0.5)) or 0 <= hold - fade <= 2
        ):
            raise ValueError("The timed fade has an inconsistent fade and hold duration.")
        previous = end
    return len(breaks)


def audit_media(
    video: Path,
    receipt: Path,
    root: Path,
    *,
    ffmpeg: str | None = None,
    ffprobe: str | None = None,
) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []
    result: dict[str, Any] = {"passed": False, "checks": checks, "policyVersion": POLICY_VERSION}

    def check(name: str, passed: bool, detail: str, *, warning: bool = False) -> None:
        checks.append(
            {
                "name": name,
                "passed": passed,
                "detail": detail,
                "warning": warning,
                "severity": "warning" if warning else "error",
            }
        )

    try:
        video = video.resolve(strict=True)
        if video.suffix.lower() != ".mp4" or not video.is_file():
            raise ValueError("MP4 is required")
        proof = load_receipt(receipt)
        declared_hash, identity, width, height, frames, duration, fps = render_identity(proof)
        media_hash = sha256(video)
    except (OSError, OverflowError, RecursionError, ValueError, TypeError):
        check("Remotion receipt", False, "The MP4 or its Remotion render receipt is invalid.")
        return result

    result.update(
        sha256=media_hash,
        compositionId=identity,
        durationSeconds=duration,
        videoFrames=frames,
        width=width,
        height=height,
        frameRate=fps,
    )
    if not hmac.compare_digest(media_hash, declared_hash):
        check("Remotion receipt", False, "The MP4 SHA-256 does not match its render receipt.")
        return result
    check("Remotion receipt", True, "Known composition and matching MP4 SHA-256.")

    universal = identity.startswith("Universal")
    kids = identity == "KidsStory"
    visual_version = proof.get("visualReviewVersion")
    strict_visuals = (
        universal and type(visual_version) is int and visual_version in VISUAL_REVIEW_VERSIONS
    )
    # Visual cut pacing is a non-fatal QA warning, never a blocking error: a
    # finished, fully decoded MP4 is kept even when a hold runs long. Ken
    # Burns sub-cuts (see verify_visual_cuts) normally keep this passing.
    if universal and "visualReviewVersion" in proof and not strict_visuals:
        check(
            "Visual cut pacing",
            False,
            "Unknown visual receipt version. Recorded as a warning; the rendered MP4 is retained.",
            warning=True,
        )
    elif strict_visuals:
        result["visualReviewVersion"] = visual_version
        try:
            visual_cuts, longest_cut = verify_visual_cuts(proof, frames, fps)
        except (KeyError, OverflowError, TypeError, ValueError) as error:
            check(
                "Visual cut pacing",
                False,
                str(error) + " Recorded as a warning; the rendered MP4 is retained.",
                warning=True,
            )
        else:
            result.update(visualCuts=visual_cuts, longestVisualCutSeconds=longest_cut)
            check(
                "Visual cut pacing",
                True,
                f"{visual_cuts} verified cuts. Longest visual hold {longest_cut:.2f} seconds.",
            )

    ffmpeg = tool_path("ffmpeg", root, ffmpeg)
    ffprobe = tool_path("ffprobe", root, ffprobe)
    if not ffmpeg or not ffprobe:
        check("Media tools", False, "FFmpeg and FFprobe are required for the upload audit.")
        return result
    try:
        video_index, audio_index, audio_length = inspect_streams(
            ffprobe,
            video,
            width,
            height,
            frames,
            duration,
            fps,
            broadcast=kids or proof.get("renderProfile") in UNIVERSAL_PROFILES,
            kids=kids,
        )
    except (
        AttributeError,
        KeyError,
        OSError,
        OverflowError,
        subprocess.TimeoutExpired,
        TypeError,
        ValueError,
        ZeroDivisionError,
    ):
        check(
            "MP4 streams", False, "Expected positive duration and matching H.264 and AAC streams."
        )
        return result
    check("MP4 streams", True, "Video, audio, frame rate, dimensions, and duration match.")

    try:
        decoded, black_holds, silences, rms, peak = scan_media(
            ffmpeg,
            video,
            video_index,
            audio_index,
            black_hold_seconds=0 if strict_visuals or kids else BLACK_HOLD_SECONDS,
        )
    except (OSError, subprocess.TimeoutExpired, ValueError):
        check("Full decode", False, "The complete picture and soundtrack could not be decoded.")
        return result
    check("Full decode", decoded == frames, f"Decoded {decoded:d} of {frames:d} expected frames.")
    audible = min(audio_length, max(0.0, audio_length - sum(silences)))
    sound_ok = (
        math.isfinite(rms) and rms > SILENCE_LEVEL_DB and audible >= min(0.2, audio_length / 2)
    )
    check(
        "Non-silent audio",
        sound_ok,
        f"Audio signal detected at {rms:.1f} dBFS RMS."
        if sound_ok
        else "The soundtrack is silent or has too little signal to pass.",
    )
    if sound_ok:
        check(
            "Audio peak",
            math.isfinite(peak) and peak < MAX_TRUE_PEAK_DBTP,
            f"Measured encoded true peak {peak:.1f} dBTP.",
        )
        if math.isfinite(peak):
            result["truePeakDbtp"] = peak
    longest_black = max((end - start for start, end in black_holds), default=0.0)
    if strict_visuals and "timedBreaks" in proof:
        try:
            breaks = check_timed_breaks(proof, frames, fps, black_holds)
        except (AttributeError, TypeError, ValueError) as error:
            check("Black frames", False, str(error))
        else:
            check("Black frames", True, f"Verified the {breaks} requested timed fades.")
    elif strict_visuals or kids:
        check(
            "Black frames",
            not black_holds,
            f"Detected a near-black interval of {longest_black:.3f} seconds."
            if black_holds
            else "No black or near-black frames detected.",
        )
    else:
        check(
            "Black frames",
            longest_black <= BLACK_HOLD_SECONDS,
            f"No near-black hold longer than {BLACK_HOLD_SECONDS:g} seconds."
            if longest_black <= BLACK_HOLD_SECONDS
            else f"A sustained near-black hold lasted {longest_black:.2f} seconds.",
        )
    narration_version = proof.get("narrationVerification")
    if kids:
        try:
            speech_cues, correlation = verify_kids_dialogue(
                ffmpeg, video, receipt, proof, frames, fps
            )
        except (
            AttributeError,
            KeyError,
            OSError,
            OverflowError,
            TypeError,
            ValueError,
            subprocess.TimeoutExpired,
        ) as error:
            detail = (
                str(error)
                if isinstance(error, ValueError)
                else "The exact Kids Story dialogue and mouth timing could not be verified."
            )
            check("Encoded dialogue and lip sync", False, detail)
        else:
            check(
                "Encoded dialogue and lip sync",
                correlation >= 0.58,
                f"Compared {speech_cues} timed spoken lines against the encoded mix (minimum match {correlation:.2f}).",
            )
            result["kidsStoryVerification"] = 1
            result["verifiedSpeechCues"] = speech_cues
            result["minimumSpeechMatch"] = round(correlation, 4)
    if (
        universal
        and visual_version == 2
        and (type(narration_version) is not int or narration_version != 1)
    ):
        check(
            "Encoded narration",
            False,
            "The current receipt requires the narration or soundtrack check.",
        )
    elif universal and type(narration_version) is int and narration_version == 1:
        result["narrationVerification"] = 1
        generated = proof.get("generatedMedia")
        plan = generated.get("plan") if isinstance(generated, dict) else None
        if not isinstance(plan, dict):
            check("Encoded narration", False, "The receipt has no readable narration plan.")
        elif plan.get("narration") is not False:
            try:
                speech_cues, correlation = verify_encoded_narration(
                    ffmpeg, video, receipt, proof, duration
                )
            except (
                AttributeError,
                KeyError,
                OSError,
                OverflowError,
                TypeError,
                ValueError,
                subprocess.TimeoutExpired,
            ):
                check(
                    "Encoded narration",
                    False,
                    "The exact rendered speech track could not be verified.",
                )
            else:
                check(
                    "Encoded narration",
                    correlation >= 0.58,
                    f"Compared {speech_cues} spoken cues to the exact narration stem (minimum match {correlation:.2f}).",
                )
                result["verifiedSpeechCues"] = speech_cues
                result["minimumSpeechMatch"] = round(correlation, 4)
        elif strict_visuals:
            try:
                pcm = speech_pcm(ffmpeg, video, "mov", bandpass=False)
                size = min(SPEECH_RATE * 2, len(pcm) // 3)
                varied = (
                    sum(
                        has_varying_waveform(pcm[offset : offset + size])
                        for offset in (0, (len(pcm) - size) // 2, len(pcm) - size)
                    )
                    >= 2
                )
            except (OSError, ValueError, subprocess.TimeoutExpired):
                varied = False
            check(
                "Soundtrack variation",
                varied,
                "Verified a changing audio waveform."
                if varied
                else "The soundtrack is silent, tonal, or does not contain enough variation.",
            )
    try:
        stable = hmac.compare_digest(media_hash, sha256(video))
    except OSError:
        stable = False
    check(
        "Stable media", stable, "The MP4 is unchanged." if stable else "The MP4 changed during QA."
    )
    result["warnings"] = [
        item["name"] for item in checks if not item["passed"] and item.get("warning")
    ]
    result["passed"] = all(item["passed"] or item.get("warning") for item in checks)
    return result
