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
from fractions import Fraction
from pathlib import Path
from typing import Any

COMPOSITIONS = {
    "WildlifeShort": ("short", "wildlife_youtube", 1080, 1920),
    "WildlifeLoop": ("long", "wildlife_youtube", 1920, 1080),
    "UniversalShort": ("short", "universal_studio", 1080, 1920),
    "UniversalVideo": ("long", "universal_studio", 1920, 1080),
}
FRAME_RATE = 30
BROADCAST_FRAME_RATE = 60
POLICY_VERSION = 2
BLACK_HOLD_SECONDS = 0.5
SILENCE_LEVEL_DB = -55
MAX_TRUE_PEAK_DBTP = -0.1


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


def load_identity(
    receipt: Path,
) -> tuple[str, str, int, int, int, float, int]:
    with receipt.open("rb") as source:
        data = source.read(1024 * 1024 + 1)
    if len(data) > 1024 * 1024:
        raise ValueError("receipt is too large")
    proof = json.loads(data, object_pairs_hook=unique_object)
    if not isinstance(proof, dict):
        raise ValueError("receipt must be an object")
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
    expected_fps = BROADCAST_FRAME_RATE if profile == "universal-broadcast-v1" else FRAME_RATE
    length = positive_duration(proof.get("actualDuration"))
    if (
        not isinstance(declared_hash, str)
        or not re.fullmatch(r"[0-9a-fA-F]{64}", declared_hash)
        or proof.get("format") != format_name
        or actual_mode != mode
        or (
            profile is not None
            and (profile != "universal-broadcast-v1" or mode != "universal_studio")
        )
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


def inspect_streams(
    ffprobe: str, video: Path, width: int, height: int, frames: int, length: float, fps: int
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
    container_tolerance = 1024 / 48000 + 0.001 if fps == BROADCAST_FRAME_RATE else 0.001
    if (
        picture.get("codec_name") != "h264"
        or sound.get("codec_name") != "aac"
        or (picture.get("width"), picture.get("height")) != (width, height)
        or Fraction(picture.get("avg_frame_rate", "0")) != fps
        or (fps == BROADCAST_FRAME_RATE and picture.get("pix_fmt") != "yuv420p")
        or int(picture.get("nb_frames", 0)) != frames
        or not math.isclose(actual_duration, length, rel_tol=0, abs_tol=container_tolerance)
        or not math.isclose(picture_length, length, rel_tol=0, abs_tol=0.001)
        or not math.isclose(sound_length, length, rel_tol=0, abs_tol=0.15)
    ):
        raise ValueError("streams do not match the render receipt")
    return int(picture["index"]), int(sound["index"]), sound_length


def scan_media(
    ffmpeg: str, video: Path, video_index: int, audio_index: int
) -> tuple[int, list[float], list[float], float, float]:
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
            f"blackdetect=d={BLACK_HOLD_SECONDS}:pic_th=0.985:pix_th=0.055",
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
    black_holds = [float(value) for value in re.findall(r"black_duration:([\d.]+)", scanned.stderr)]
    silences = [
        float(value) for value in re.findall(r"silence_duration:\s*([\d.]+)", scanned.stderr)
    ]
    return int(counts[-1]), black_holds, silences, float(rms_levels[-1]), float(true_peaks[-1])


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

    def check(name: str, passed: bool, detail: str) -> None:
        checks.append({"name": name, "passed": passed, "detail": detail})

    try:
        video = video.resolve(strict=True)
        if video.suffix.lower() != ".mp4" or not video.is_file():
            raise ValueError("MP4 is required")
        declared_hash, identity, width, height, frames, duration, fps = load_identity(receipt)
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

    ffmpeg = tool_path("ffmpeg", root, ffmpeg)
    ffprobe = tool_path("ffprobe", root, ffprobe)
    if not ffmpeg or not ffprobe:
        check("Media tools", False, "FFmpeg and FFprobe are required for the upload audit.")
        return result
    try:
        video_index, audio_index, audio_length = inspect_streams(
            ffprobe, video, width, height, frames, duration, fps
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
            ffmpeg, video, video_index, audio_index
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
    longest_black = max(black_holds, default=0.0)
    check(
        "Black frames",
        longest_black <= BLACK_HOLD_SECONDS,
        f"No near-black hold longer than {BLACK_HOLD_SECONDS:g} seconds."
        if longest_black <= BLACK_HOLD_SECONDS
        else f"A sustained near-black hold lasted {longest_black:.2f} seconds.",
    )
    try:
        stable = hmac.compare_digest(media_hash, sha256(video))
    except OSError:
        stable = False
    check(
        "Stable media", stable, "The MP4 is unchanged." if stable else "The MP4 changed during QA."
    )
    result["passed"] = all(item["passed"] for item in checks)
    return result
