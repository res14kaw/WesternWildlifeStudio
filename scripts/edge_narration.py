"""Synthesize a bounded batch of scenes and return Edge word timestamps."""

from __future__ import annotations

import asyncio
import json
import sys
from itertools import groupby
from pathlib import Path

import aiohttp
import edge_tts
from edge_tts.exceptions import EdgeTTSException


async def synthesize(
    directory: Path,
    voice: str,
    scenes: list[str],
    rate: int = 0,
    pitch: int = 0,
    chapters: list[str | None] | None = None,
) -> list:
    if not 1 <= len(scenes) <= 400 or any(
        not isinstance(text, str) or not 1 <= len(text) <= 500 for text in scenes
    ):
        raise ValueError("Invalid narration script.")
    if type(rate) is not int or not -20 <= rate <= 20:
        raise ValueError("Invalid speech rate.")
    if type(pitch) is not int or not -12 <= pitch <= 12:
        raise ValueError("Invalid speech pitch.")
    if chapters is not None and (
        len(chapters) != len(scenes)
        or any(chapter is not None and not isinstance(chapter, str) for chapter in chapters)
    ):
        raise ValueError("Invalid narration chapter list.")

    async def render(prefix: str, text: str) -> list[dict]:
        communication = edge_tts.Communicate(
            text,
            voice,
            rate=f"{rate:+d}%",
            pitch=f"{pitch:+d}Hz",
            boundary="WordBoundary",
            connect_timeout=12,
            receive_timeout=20,
            max_retries=0,
        )
        words: list[dict] = []
        target = directory / f"{prefix}.mp3"
        partial = target.with_suffix(".partial")
        try:
            with partial.open("wb") as output:
                async for chunk in communication.stream():
                    if chunk["type"] == "audio":
                        output.write(chunk["data"])
                    elif chunk["type"] == "WordBoundary":
                        start = chunk["offset"]
                        words.append(
                            {
                                "text": chunk["text"],
                                "startMs": round(start / 10_000),
                                "endMs": round((start + chunk["duration"]) / 10_000),
                            }
                        )
            if not partial.stat().st_size:
                raise ValueError("Narration was empty.")
            partial.replace(target)
        finally:
            partial.unlink(missing_ok=True)
        return words

    inflight = asyncio.Semaphore(1 if chapters is not None else 2)

    async def bounded_render(prefix: str, text: str) -> list[dict]:
        async with inflight:
            for delay in (1, 2):
                try:
                    return await render(prefix, text)
                except (EdgeTTSException, aiohttp.ClientError, TimeoutError):
                    await asyncio.sleep(delay)
            return await render(prefix, text)

    async def render_group(group: list[int]) -> list[dict]:
        base = f"edge-chapter-{group[0]}"
        text = " ".join(scenes[index] for index in group)
        try:
            words = await bounded_render(base, text)
            aligned = split_timings([scenes[index] for index in group], words)
        except (EdgeTTSException, aiohttp.ClientError, TimeoutError, ValueError):
            # Keep the same voice when the service changed its boundary segmentation.
            return [
                {
                    "file": f"edge-{index}.mp3",
                    "words": await bounded_render(f"edge-{index}", scenes[index]),
                }
                for index in group
            ]
        return [{"file": base + ".mp3", **timing} for timing in aligned]

    if chapters is not None:
        groups = [
            chunk
            for _, indices in groupby(range(len(scenes)), key=chapters.__getitem__)
            for chunk in batches(list(indices))
        ]
        grouped = await asyncio.wait_for(
            asyncio.gather(*(render_group(group) for group in groups)),
            timeout=min(720, 45 + len(groups) * 15),
        )
        return [timing for group in grouped for timing in group]

    return await asyncio.wait_for(
        asyncio.gather(
            *(bounded_render(f"edge-{index}", text) for index, text in enumerate(scenes))
        ),
        timeout=min(720, 25 + len(scenes) * 7),
    )


def batches(items: list[int]) -> list[list[int]]:
    return [items[start : start + 4] for start in range(0, len(items), 4)]


def spoken_text(text: str) -> str:
    return "".join(character for character in text.casefold() if character.isalnum())


def split_timings(scenes: list[str], marks: list[dict]) -> list[dict]:
    groups = []
    index = 0
    for scene in scenes:
        expected = spoken_text(scene)
        start = index
        accepted = ""
        while index < len(marks) and len(accepted) < len(expected):
            accepted += spoken_text(marks[index]["text"])
            index += 1
        if index == start or accepted != expected:
            raise ValueError("The speech boundaries do not match the scene text.")
        groups.append(marks[start:index])
    if index != len(marks):
        raise ValueError("The speech provider returned extra boundaries.")
    timings = []
    for position, words in enumerate(groups):
        start_ms = max(0, words[0]["startMs"] - 35)
        end_ms = words[-1]["endMs"] + 85
        if position + 1 < len(groups):
            end_ms = min(end_ms, groups[position + 1][0]["startMs"] - 25)
        if end_ms <= start_ms or end_ms < words[-1]["endMs"]:
            raise ValueError("The speech boundary overlaps the next scene.")
        timings.append(
            {
                "startMs": start_ms,
                "endMs": end_ms,
                "words": [
                    {
                        **word,
                        "startMs": word["startMs"] - start_ms,
                        "endMs": word["endMs"] - start_ms,
                    }
                    for word in words
                ],
            }
        )
    return timings


def main() -> int:
    try:
        manifest = Path(sys.argv[1]).resolve(strict=True)
        config = json.loads(manifest.read_text(encoding="utf-8"))
        words = asyncio.run(
            synthesize(
                manifest.parent,
                config["voice"],
                config["scenes"],
                config.get("rate", 0),
                config.get("pitch", 0),
                config.get("chapters"),
            )
        )
        print(json.dumps(words))
    except aiohttp.ClientResponseError as error:
        # Keep response headers and request data out of the Windows UI and project logs.
        print(f"Edge narration service returned HTTP {error.status}.", file=sys.stderr)
        return 1
    except TimeoutError:
        print("Edge narration timed out.", file=sys.stderr)
        return 1
    except aiohttp.ClientError:
        print("Edge narration could not connect to the speech service.", file=sys.stderr)
        return 1
    except EdgeTTSException:
        print("Edge narration service returned invalid or empty audio.", file=sys.stderr)
        return 1
    except OSError:
        print("Edge narration could not read its manifest or write its audio.", file=sys.stderr)
        return 1
    except (IndexError, KeyError, TypeError, ValueError):
        print("Edge narration rejected the speech manifest or timing data.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
