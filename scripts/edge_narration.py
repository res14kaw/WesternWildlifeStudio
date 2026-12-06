"""Synthesize a bounded batch of scenes and return Edge word timestamps."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import aiohttp
import edge_tts
from edge_tts.exceptions import EdgeTTSException


async def synthesize(
    directory: Path, voice: str, scenes: list[str], rate: int = 0, pitch: int = 0
) -> list[list[dict]]:
    if not 1 <= len(scenes) <= 400 or any(
        not isinstance(text, str) or not 1 <= len(text) <= 500 for text in scenes
    ):
        raise ValueError("Invalid narration script.")
    if type(rate) is not int or not -20 <= rate <= 20:
        raise ValueError("Invalid speech rate.")
    if type(pitch) is not int or not -12 <= pitch <= 12:
        raise ValueError("Invalid speech pitch.")

    async def render(index: int, text: str) -> list[dict]:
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
        target = directory / f"edge-{index}.mp3"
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

    inflight = asyncio.Semaphore(2)

    async def bounded_render(index: int, text: str) -> list[dict]:
        async with inflight:
            try:
                return await render(index, text)
            except (EdgeTTSException, aiohttp.ClientError, TimeoutError):
                await asyncio.sleep(1)
            return await render(index, text)

    return await asyncio.wait_for(
        asyncio.gather(*(bounded_render(index, text) for index, text in enumerate(scenes))),
        timeout=min(720, 25 + len(scenes) * 7),
    )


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
            )
        )
        print(json.dumps(words))
    except (
        EdgeTTSException,
        aiohttp.ClientError,
        TimeoutError,
        OSError,
        IndexError,
        KeyError,
        TypeError,
        ValueError,
    ):
        print("Edge narration unavailable. The Studio can use its local voice.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
