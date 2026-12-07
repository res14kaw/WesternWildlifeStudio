"""Compose the original instrumental score and cues for an animated story."""

import array
import json
import math
import random
import sys
import wave
from pathlib import Path

RATE = 24000
TAU = 2 * math.pi


def compose(timeline, output):
    duration = timeline["seconds"]
    left = array.array("f", [0]) * round(duration * RATE)
    right = array.array("f", [0]) * len(left)
    rng = random.Random(10381)

    def bell(at, note, gain, pan, decay=0.57, bright=False):
        frequency = 440 * 2 ** ((note - 69) / 12)
        start = round(at * RATE)
        length = min(round(decay * 4 * RATE), len(left) - start)
        weight_left = math.sqrt((1 - pan) / 2)
        weight_right = math.sqrt((1 + pan) / 2)
        tone = TAU * frequency / RATE
        second = 0.23 if bright else 0.13
        for offset in range(length):
            age = offset / RATE
            attack = min(1, age / 0.015)
            edge = min(1, (length - offset) / (RATE * 0.035))
            fundamental = math.sin(tone * offset) * math.exp(-age / decay)
            upper = math.sin(tone * 2.005 * offset) * math.exp(-age / (decay * 0.36))
            overtone = math.sin(tone * 3.01 * offset) * math.exp(-age / (decay * 0.25))
            value = gain * attack * edge * (fundamental + second * upper + 0.04 * overtone)
            left[start + offset] += weight_left * value
            right[start + offset] += weight_right * value

    chords = [
        (50, 57, 62, 66, 69),
        (47, 54, 59, 62, 66),
        (43, 55, 62, 67, 71),
        (45, 57, 61, 64, 69),
    ]
    progression = (0, 0, 1, 2, 0, 3, 2, 0)
    bar = 3.67
    for i in range(math.ceil(duration / bar)):
        if i * bar > duration - 2.4:
            break
        root, fifth, first, third, high = chords[progression[i % len(progression)]]
        start = 0.22 + i * bar
        pattern = [
            (0, root, 0.055),
            (0.65, first, 0.043),
            (1.44, third, 0.048),
            (2.16, fifth, 0.04),
        ]
        if i % 3 != 1:
            pattern.append((2.77, high, 0.034))
        for offset, note, gain in pattern:
            bell(start + offset, note, gain, rng.uniform(-0.38, 0.38), 0.54)

    fps = timeline["format"]["fps"]
    notes = (74, 76, 78, 81, 86)
    for scene in timeline["scenes"]:
        for line in scene["lines"]:
            number = line.get("lights") or line.get("count")
            if type(number) is int and number > 0:
                at = (scene["startFrame"] + line["beatFrame"]) / fps
                bell(
                    at,
                    notes[(number - 1) % len(notes)],
                    0.14 if "lights" in line else 0.102,
                    -0.15 + min(number, 5) * 0.055,
                    0.38,
                    True,
                )
    for index, note in enumerate((62, 66, 69, 74)):
        bell(duration - 2.15 + index * 0.20, note, 0.076, -0.24 + index * 0.13, 0.58)

    pcm = array.array("h", [0]) * (2 * len(left))
    for index, (first, second) in enumerate(zip(left, right)):
        fade = min(1, index / (RATE * 0.19), (len(left) - index) / (RATE * 0.58))
        pcm[index * 2] = round(max(-0.98, min(0.98, first * fade)) * 32767)
        pcm[index * 2 + 1] = round(max(-0.98, min(0.98, second * fade)) * 32767)
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(output), "wb") as audio:
        audio.setparams((2, 2, RATE, len(left), "NONE", "not compressed"))
        audio.writeframes(pcm.tobytes())


if __name__ == "__main__":
    compose(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")), Path(sys.argv[2]))
