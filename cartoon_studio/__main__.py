"""CLI for creating original cartoon episodes outside the installed wildlife app."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from .art_director import CharacterBible
from .audio_studio import prepare_audio
from .renderer import atomic_json, digest, episode_lock, fingerprint, render_episode
from .script_engine import build_episode

PACKAGE = Path(__file__).resolve().parent
WORKSPACE = PACKAGE.parent


def config_from(path: Path) -> dict:
    # The supplied configuration uses the JSON-compatible subset of YAML 1.2.
    config = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(config, dict):
        raise ValueError("The config must contain a YAML mapping.")
    return config


def media_tool(name: str) -> str:
    suffix = ".exe" if os.name == "nt" else ""
    bundled = WORKSPACE / ".desktop-runtime" / "ffmpeg" / (name + suffix)
    configured = os.environ.get(f"CARTOON_{name.upper()}") or shutil.which(name)
    if configured:
        return str(Path(configured).resolve(strict=True))
    if bundled.is_file():
        return str(bundled)
    raise ValueError(f"Install {name} or set CARTOON_{name.upper()} to its executable.")


def output_directory(folder: Path | None, mode: str) -> Path:
    default = (
        Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".local/share"))) / "CartoonStudio"
    )
    requested = (folder or default / mode).expanduser().resolve()
    if requested.is_relative_to(WORKSPACE) and not requested.is_relative_to(PACKAGE / "output"):
        raise ValueError(
            "Use a new output folder outside the wildlife workspace or cartoon_studio/output."
        )
    return requested


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Plan and render a local original cartoon.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--pilot", action="store_true", help="Build the original 20-second, three-shot pilot."
    )
    mode.add_argument(
        "--full-episode", action="store_true", help="Build a strict 25-minute episode."
    )
    parser.add_argument("--config", type=Path, default=PACKAGE / "config.yaml")
    script = parser.add_mutually_exclusive_group()
    script.add_argument(
        "--screenplay", type=Path, help="Read a previously authored strict JSON screenplay."
    )
    script.add_argument(
        "--llm", action="store_true", help="Opt in to the configured Gemini screenplay API."
    )
    parser.add_argument(
        "--plan-only",
        action="store_true",
        help="Validate and save the screenplay without rendering.",
    )
    parser.add_argument(
        "--output", type=Path, help="Choose a separate output folder. Reuse it to resume."
    )
    parser.add_argument("--memory", type=Path, help="Path to a separate continuity database.")
    parser.add_argument("--brief", help="Original creator brief for Gemini full-episode planning.")
    parser.add_argument("--no-captions", action="store_true", help="Omit selectable MP4 subtitles.")
    parser.add_argument(
        "--style",
        choices=("painted-cel", "soft-dimensional", "dimensional-3d"),
        help="Override the configured visual style for this render.",
    )
    return parser.parse_args()


def cached_audio(episode: dict, bible: dict, directory: Path, tools: dict, config: dict) -> dict:
    # Reuse a verified recording, including its lip timings, on render resume.
    tag = fingerprint([episode, config.get("audio", {}), digest(PACKAGE / "audio_studio.py")])
    path = directory / "audio" / tag[:12]
    receipt = path / "audio-receipt.json"
    if receipt.is_file():
        try:
            saved = json.loads(receipt.read_text(encoding="utf-8"))
            master = Path(saved["master"]).resolve()
            if (
                master.is_relative_to(path)
                and master.is_file()
                and digest(master) == saved["master_sha256"]
            ):
                print("Reused verified dialogue, lip cues and master audio.", flush=True)
                return saved
        except (OSError, KeyError, ValueError, TypeError):
            pass
    print("Recording dialogue, aligning mouth shapes and mixing three audio stems.", flush=True)
    return prepare_audio(episode, bible, path, tools, config)


def main() -> int:
    args = parse_args()
    try:
        config = config_from(args.config)
        if args.style:
            config["style"] = args.style
        mode = "pilot" if args.pilot else "full-episode"
        if args.pilot and args.llm:
            raise ValueError(
                "The repeatable pilot uses a local screenplay. Use --llm with --full-episode."
            )
        if args.no_captions:
            config["captions"] = False
        directory = output_directory(args.output, mode)
        memory = (
            args.memory.resolve() if args.memory else directory.parent / "episode-memory.sqlite"
        )
        if memory.is_relative_to(WORKSPACE) and not memory.is_relative_to(PACKAGE / "output"):
            raise ValueError("Keep episode memory outside the wildlife workspace.")
        with episode_lock(directory):
            screenplay = directory / "screenplay.json"
            source = args.screenplay or (screenplay if screenplay.is_file() else None)
            episode = build_episode(config, mode, memory, source, args.llm, args.brief)
            if (
                screenplay.exists()
                and json.loads(screenplay.read_text(encoding="utf-8")) != episode
            ):
                raise ValueError(
                    "That folder already has a different screenplay. Choose a new output folder."
                )
            atomic_json(screenplay, episode)
            print(f"Screenplay verified: {episode['title']}. {screenplay}", flush=True)
            if args.plan_only:
                return 0
            size = tuple(config.get("pilot_size" if args.pilot else "episode_size", [1280, 720]))
            if size not in {(1280, 720), (1920, 1080)}:
                raise ValueError("Choose a 1280×720 or 1920×1080 landscape output.")
            bible = CharacterBible(config, directory.parent / "art")
            series = config["series"]
            story_art = bible.prepare(series if isinstance(series, str) else series["title"])
            tools = {key: media_tool(key) for key in ("ffmpeg", "ffprobe")}
            audio = cached_audio(episode, story_art, directory, tools, config)
            path, report = render_episode(episode, audio, bible, directory, size, config, tools)
        print(
            f"Final MP4: {path}\nReceipt: {path.with_suffix('.receipt.json')}\nSHA-256: {report['sha256']}"
        )
        return 0
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, KeyError) as error:
        print(f"Cartoon Studio paused: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
