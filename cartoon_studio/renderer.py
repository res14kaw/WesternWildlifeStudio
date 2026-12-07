"""Restartable shot queue and final FFmpeg build for Cartoon Studio."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import subprocess
from contextlib import contextmanager
from fractions import Fraction
from functools import partial
from pathlib import Path

from .animator import ShotFrames
from .art_director import CharacterBible
from .motion_provider import render_external_shot


def digest(file: Path) -> str:
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fingerprint(payload: object) -> str:
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def atomic_json(path: Path, data: object) -> None:
    scratch = path.with_suffix(path.suffix + ".pending")
    scratch.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    scratch.replace(path)


@contextmanager
def episode_lock(directory: Path):
    """Use an OS-backed exclusive lock, automatically released on process exit."""
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / ".episode.lock").open("a+b") as handle:
        if handle.tell() == 0:
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt

            lock = partial(msvcrt.locking, handle.fileno(), msvcrt.LK_NBLCK, 1)
            unlock = partial(msvcrt.locking, handle.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            lock = partial(fcntl.flock, handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            unlock = partial(fcntl.flock, handle.fileno(), fcntl.LOCK_UN)
        try:
            lock()
        except OSError as error:
            raise RuntimeError(
                "Another render is already running in this episode folder."
            ) from error
        try:
            yield
        finally:
            handle.seek(0)
            unlock()


def run(args: list[str], *, timeout: int = 240) -> str:
    result = subprocess.run(
        args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )
    if result.returncode:
        evidence = (result.stderr or result.stdout).strip()[-650:]
        raise RuntimeError(f"{Path(args[0]).name} exited {result.returncode}: {evidence}")
    return result.stdout


def probe(path: Path, tools: dict) -> dict:
    return json.loads(
        run(
            [
                tools["ffprobe"],
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                str(path),
            ]
        )
    )


def verify_picture(path: Path, size: tuple[int, int], fps: int, frames: int, tools: dict) -> dict:
    data = probe(path, tools)
    video = next((s for s in data["streams"] if s["codec_type"] == "video"), {})
    if (
        (video.get("width"), video.get("height")) != size
        or video.get("codec_name") != "h264"
        or video.get("pix_fmt") != "yuv420p"
        or Fraction(video.get("avg_frame_rate", "0")) != fps
        or int(video.get("nb_frames") or 0) != frames
    ):
        raise ValueError(
            "The encoded picture does not match the screenplay's frame count or delivery profile."
        )
    return data


def verify_motion(path: Path, tools: dict) -> int:
    # Quantize representative sampled frames down to avoid counting insignificant
    # codec rounding as movement.
    evidence = run(
        [
            tools["ffmpeg"],
            "-v",
            "error",
            "-i",
            str(path),
            "-an",
            "-vf",
            "fps=4,scale=80:45:flags=area,format=gray,lut=y=floor(val/8)*8",
            "-f",
            "framemd5",
            "-",
        ],
        timeout=120,
    )
    samples = [
        line.rsplit(",", 1)[-1].strip()
        for line in evidence.splitlines()
        if not line.startswith("#")
    ]
    distinct = len(set(samples))
    if distinct < 3 or distinct < len(samples) * 0.12:
        raise ValueError("The shot did not show sufficient real movement.")
    return distinct


def encoder_args(fps: int) -> list[str]:
    return [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-g",
        str(fps * 2),
        "-threads",
        "2",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-colorspace",
        "bt709",
        "-movflags",
        "+faststart",
    ]


def rig_encode(sequence: ShotFrames, path: Path, tools: dict) -> dict:
    size, fps = sequence.size, sequence.fps
    args = [
        tools["ffmpeg"],
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgb24",
        "-video_size",
        f"{size[0]}x{size[1]}",
        "-framerate",
        str(fps),
        "-i",
        "pipe:0",
        "-an",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv",
        *encoder_args(fps),
        str(path),
    ]
    log_path = path.with_suffix(".log")
    with log_path.open("wb") as log:
        process = subprocess.Popen(
            args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log
        )
        try:
            assert process.stdin is not None
            for index in range(sequence.count):
                process.stdin.write(sequence.frame(index).tobytes())
            process.stdin.close()
            process.wait(timeout=160)
        except BrokenPipeError:
            process.wait(timeout=10)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
    if process.returncode:
        raise RuntimeError(
            "FFmpeg refused the shot frames. "
            + log_path.read_text(encoding="utf-8", errors="replace")[-500:]
        )
    shape_types = {actor: sorted(shapes - {"X"}) for actor, shapes in sequence.mouth_shapes.items()}
    for actor in {line["character_id"] for line in sequence.lines} & set(sequence.actors):
        if not shape_types[actor] and any(
            line["end"] - line["start"] > 0.22
            for line in sequence.lines
            if line["character_id"] == actor and line["end"] > 0.25
        ):
            raise ValueError(f"No audible mouth shapes were rendered for {actor}.")
    backend = (
        "articulated local 3D rig"
        if sequence.bible.style == "dimensional-3d"
        else "articulated local 2D rig"
    )
    return {"backend": backend, "mouth_shapes": shape_types}


def _external(
    sequence: ShotFrames, shot: dict, target: Path, config: dict, tools: dict, bible: CharacterBible
) -> dict | None:
    if config.get("motion", {}).get("backend") != "comfyui":
        return None
    # Local rigs preserve exact speaking cues. An external video is not proof
    # of lip sync, even if the graph accepts a dialogue track.
    if shot["dialogue_lines"] or sequence.lines:
        return None
    keyframe = target.with_suffix(".png")
    sequence.keyframe(keyframe)
    raw = target.with_suffix(".external.mp4")
    hinted = {
        **shot,
        "duration_seconds": sequence.count / sequence.fps,
        "seed": sequence.seed,
        "reference_images": {actor: bible.references[actor] for actor in sequence.actors},
    }
    metadata = render_external_shot(config, raw, keyframe, hinted)
    if not metadata:
        return None
    width, height = sequence.size
    fit = f"fps={sequence.fps},scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}"
    try:
        run(
            [
                tools["ffmpeg"],
                "-v",
                "error",
                "-y",
                "-i",
                str(raw),
                "-vf",
                fit,
                "-an",
                "-frames:v",
                str(sequence.count),
                *encoder_args(sequence.fps),
                str(target),
            ]
        )
        verify_picture(target, sequence.size, sequence.fps, sequence.count, tools)
        verify_motion(target, tools)
        return metadata
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired):
        return None


def shots_in(episode: dict):
    for act in episode["acts"]:
        for scene in act["scenes"]:
            yield from scene["shots"]


class ShotQueue:
    def __init__(self, state: Path):
        self.connection = sqlite3.connect(state, timeout=20)
        self.connection.execute("PRAGMA journal_mode=WAL")
        self.connection.execute("""CREATE TABLE IF NOT EXISTS shots (
            input_key TEXT PRIMARY KEY, shot_id TEXT NOT NULL, status TEXT NOT NULL,
            sha256 TEXT, artifact TEXT, evidence TEXT, error TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)""")
        self.connection.commit()

    def reuse(self, key: str, path: Path) -> dict | None:
        row = self.connection.execute(
            "SELECT sha256, evidence FROM shots WHERE input_key=? AND status='verified'", (key,)
        ).fetchone()
        return json.loads(row[1]) if row and path.is_file() and digest(path) == row[0] else None

    def update(
        self,
        key: str,
        shot_id: str,
        status: str,
        path: Path | None = None,
        evidence: dict | None = None,
        error: str | None = None,
    ) -> None:
        values = (
            key,
            shot_id,
            status,
            digest(path) if path else None,
            str(path) if path else None,
            json.dumps(evidence) if evidence else None,
            error,
        )
        with self.connection:
            self.connection.execute(
                """INSERT INTO shots (input_key,shot_id,status,sha256,artifact,evidence,error)
                VALUES(?,?,?,?,?,?,?) ON CONFLICT(input_key) DO UPDATE SET status=excluded.status,
                sha256=excluded.sha256,artifact=excluded.artifact,evidence=excluded.evidence,
                error=excluded.error,updated_at=CURRENT_TIMESTAMP""",
                values,
            )

    def close(self) -> None:
        self.connection.close()


def subtitle_time(seconds: float) -> str:
    ms = max(0, round(seconds * 1000))
    hours, ms = divmod(ms, 3_600_000)
    minutes, ms = divmod(ms, 60_000)
    seconds, ms = divmod(ms, 1000)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def subtitles(pieces: list[dict], audio: dict, fps: int, duration: float, file: Path) -> bool:
    lines = set()
    for part in pieces:
        offset = part["start_frame"] / fps
        for line in audio["shots"].get(part["shot_id"], {}).get("lines", []):
            start, end = max(0, offset + line["start"]), min(duration, offset + line["end"])
            if (
                end > start
                and line.get("text")
                and line["end"] > 0
                and line["start"] < part["frames"] / fps
            ):
                whole = (round(start, 3), round(end, 3), " ".join(line["text"].split()))
                lines.add(whole)
    if not lines:
        return False
    # Sort finite-duration cues and close one just before the next if the editor prelaps.
    cues = sorted(lines)
    for i, (start, end, text) in enumerate(cues[:-1]):
        cues[i] = (start, max(start + 0.001, min(end, cues[i + 1][0])), text)
    file.write_text(
        "\n\n".join(
            f"{i}\n{subtitle_time(start)} --> {subtitle_time(end)}\n{text}"
            for i, (start, end, text) in enumerate(cues, 1)
        )
        + "\n",
        encoding="utf-8",
    )
    return True


def compile_movie(
    shots: list[dict],
    audio: dict,
    episode: dict,
    size: tuple[int, int],
    directory: Path,
    config: dict,
    tools: dict,
) -> tuple[Path, dict]:
    fps = episode["fps"]
    frames = sum(shot["frames"] for shot in shots)
    duration = frames / fps
    signature = fingerprint(
        [
            episode,
            [shot["sha256"] for shot in shots],
            audio["master_sha256"],
            bool(config.get("captions")),
        ]
    )
    final = directory / f"{episode['episode_id']}-{signature[:10]}.mp4"
    receipt = final.with_suffix(".receipt.json")
    if final.is_file() and receipt.is_file():
        prior = json.loads(receipt.read_text(encoding="utf-8"))
        if prior.get("sha256") == digest(final):
            print("Verified existing final export.", flush=True)
            return final, prior
    concat = directory / f"{signature[:10]}-shots.ffconcat"
    # Only generated ASCII basenames inside the shots directory go into FFconcat.
    concat.write_text(
        "ffconcat version 1.0\n"
        + "".join(f"file shots/{Path(part['path']).name}\n" for part in shots),
        encoding="ascii",
    )
    captions = final.with_suffix(".srt")
    has_subtitles = bool(
        config.get("captions") and subtitles(shots, audio, fps, duration, captions)
    )
    temporary = final.with_suffix(".pending.mp4")
    args = [
        tools["ffmpeg"],
        "-v",
        "error",
        "-y",
        "-f",
        "concat",
        "-safe",
        "1",
        "-i",
        str(concat),
        "-i",
        audio["master"],
    ]
    if has_subtitles:
        args.extend(["-i", str(captions)])
    args.extend(["-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k"])
    if has_subtitles:
        args.extend(["-map", "2:0", "-c:s", "mov_text", "-metadata:s:s:0", "language=eng"])
    args.extend(["-movflags", "+faststart", str(temporary)])
    run(args)
    parsed = verify_picture(temporary, size, fps, frames, tools)
    mix = next((stream for stream in parsed["streams"] if stream["codec_type"] == "audio"), None)
    if (
        not mix
        or abs(float(mix["duration"]) - duration) > 0.060
        or mix.get("sample_rate") != "48000"
    ):
        raise ValueError("The final audio does not cover the exact video timeline.")
    run(
        [
            tools["ffmpeg"],
            "-v",
            "error",
            "-xerror",
            "-i",
            str(temporary),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0",
            "-f",
            "null",
            "-",
        ],
        timeout=max(180, int(duration) * 2),
    )
    temporary.replace(final)
    report = {
        "file": str(final),
        "sha256": digest(final),
        "width": size[0],
        "height": size[1],
        "fps": fps,
        "frames": frames,
        "seconds": duration,
        "full_decode": True,
        "audio": audio["measurement"],
        "voice_provider": audio["voice_provider"],
        "lip_sync": audio["lip_sync"],
        "captions": str(captions) if has_subtitles else None,
        "shots": shots,
    }
    atomic_json(receipt, report)
    return final, report


def render_episode(
    episode: dict,
    audio: dict,
    bible: CharacterBible,
    directory: Path,
    size: tuple[int, int],
    config: dict,
    tools: dict,
) -> tuple[Path, dict]:
    directory = directory.resolve()
    output = directory / "shots"
    output.mkdir(parents=True, exist_ok=True)
    queue = ShotQueue(directory / "episode_state.db")
    pieces = []
    start_frame = 0
    fps = episode["fps"]
    attempts = int(config.get("max_shot_attempts", 2))
    code_id = [digest(Path(__file__)), digest(Path(__file__).with_name("animator.py"))]
    if not 1 <= attempts <= 4:
        raise ValueError("Use between one and four attempts per shot.")
    try:
        plan = list(shots_in(episode))
        for number, shot in enumerate(plan, 1):
            shot_audio = audio["shots"].get(shot["shot_id"], {})
            material = [
                shot,
                shot_audio,
                bible.identity,
                size,
                fps,
                code_id,
                config.get("motion", {}),
                episode["title"] if number == 1 else None,
            ]
            key = fingerprint(material)
            path = output / f"shot-{number:04}-{key[:12]}.mp4"
            evidence = queue.reuse(key, path)
            if evidence:
                print(f"Reused verified shot {number}/{len(plan)} ({shot['shot_id']}).", flush=True)
            else:
                scratch = path.with_suffix(".pending.mp4")
                for attempt in range(1, attempts + 1):
                    queue.update(key, shot["shot_id"], "rendering")
                    print(
                        f"Rendering shot {number}/{len(plan)} ({shot['shot_id']}) attempt {attempt}.",
                        flush=True,
                    )
                    try:
                        sequence = ShotFrames(
                            shot, shot_audio, bible, fps, size, episode["title"], number - 1
                        )
                        result = _external(sequence, shot, scratch, config, tools, bible)
                        evidence = result or rig_encode(sequence, scratch, tools)
                        verify_picture(scratch, size, fps, sequence.count, tools)
                        evidence["distinct_motion_samples"] = verify_motion(scratch, tools)
                        scratch.replace(path)
                        queue.update(key, shot["shot_id"], "verified", path, evidence)
                        break
                    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
                        queue.update(key, shot["shot_id"], "failed", error=str(error)[:750])
                        if attempt == attempts:
                            raise
            frames = shot["duration_frames"]
            pieces.append(
                {
                    "shot_id": shot["shot_id"],
                    "path": str(path),
                    "sha256": digest(path),
                    "start_frame": start_frame,
                    "frames": frames,
                    **evidence,
                }
            )
            start_frame += frames
    finally:
        queue.close()
    return compile_movie(pieces, audio, episode, size, directory, config, tools)
