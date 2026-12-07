"""Frame-accurate camera and character animation for original local rigs."""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

from PIL import Image, ImageDraw

from .art_director import CREAM, INK, SIZE, CharacterBible, font, glow


def ease(phase: float) -> float:
    phase = max(0.0, min(1.0, phase))
    return phase * phase * (3.0 - 2.0 * phase)


def mouth_cue(lines: list[dict], actor: str, seconds: float) -> tuple[str, bool]:
    for line in lines:
        if line["character_id"] != actor or not line["start"] <= seconds < line["end"]:
            continue
        return next(
            (cue["value"] for cue in line["cues"] if cue["start"] <= seconds < cue["end"]), "X"
        ), True
    return "X", False


class ShotFrames:
    def __init__(
        self,
        shot: dict,
        audio: dict,
        bible: CharacterBible,
        fps: int,
        size: tuple[int, int],
        title: str = "",
        shot_number: int = 0,
    ):
        self.shot = shot
        self.lines = audio.get("lines", [])
        self.bible = bible
        self.fps = fps
        self.size = size
        self.title = title
        self.shot_number = shot_number
        self.count = shot["duration_frames"]
        self.actors = shot["characters_present"]
        with Image.open(bible.backgrounds[shot["location_id"]]) as image:
            self.background = image.convert("RGBA")
        self.action = shot["action_prompt"].casefold()
        self.camera = shot["camera_shot"]
        self.focus = next(
            (line["character_id"] for line in self.lines if line["character_id"] in self.actors),
            self.actors[0] if self.actors else None,
        )
        self.seed = int.from_bytes(hashlib.sha256(shot["shot_id"].encode()).digest()[:4], "big")
        self.font = font(25, True)
        self.mouth_shapes = {actor: set() for actor in self.actors}

    def cast_positions(self, phase: float) -> list[tuple[str, int, float]]:
        n = len(self.actors)
        positioned = []
        for i, actor in enumerate(self.actors):
            x = 640 if n == 1 else round(330 + 620 * i / (n - 1))
            if n == 2 and self.camera in {"Close-Up", "Over-the-Shoulder"}:
                x = 430 + 420 * i
            if n > 2:
                x = round(210 + 860 * i / (n - 1))
            direction = 1 if x < 640 else -1
            if any(word in self.action for word in ("walk", "approach", "cross", "trudge", "roll")):
                x += round((ease(phase) - 0.5) * 95 * direction)
            if "switch" in self.action and self.bible.characters[actor]["kind"] == "robot":
                x += round(80 * ease((phase - 0.3) / 0.38) * direction)
            positioned.append((actor, x, direction))
        return positioned

    def camera_crop(
        self, stage: Image.Image, phase: float, cast: list[tuple[str, int, float]]
    ) -> Image.Image:
        focus = next((x for actor, x, _ in cast if actor == self.focus), 640)
        transition = ease(phase)
        zoom, y = (1.015 + 0.025 * transition, 360)
        x = 640
        if self.camera == "Medium":
            zoom, y = (1.105 + 0.035 * transition, 379)
        elif self.camera in {"Close-Up", "Over-the-Shoulder"}:
            zoom, y = (1.44 + 0.065 * transition, 348)
            if len({line["character_id"] for line in self.lines}) <= 1:
                x = round(640 + (focus - 640) * (0.67 if self.camera == "Close-Up" else 0.40))
        elif self.camera == "Pan":
            zoom, x = (1.13, round(600 + 80 * transition))
        width, height = round(SIZE[0] / zoom), round(SIZE[1] / zoom)
        left = max(0, min(SIZE[0] - width, x - width // 2))
        top = max(0, min(SIZE[1] - height, y - height // 2))
        return stage.crop((left, top, left + width, top + height)).resize(
            self.size, Image.Resampling.BICUBIC
        )

    def environmental_motion(self, stage: Image.Image, time: float) -> None:
        draw = ImageDraw.Draw(stage)
        loc = self.shot["location_id"]
        if loc == "bridge":
            for i in range(8):
                x = round((116 * i + self.seed % 97 + time * (10 + i)) % 1280)
                y = 385 + i * 4
                draw.line((x, y, x + 25 + i * 7, y), fill="#688d99", width=2)
        elif loc == "garden":
            for i in range(6):
                x = 220 + i * 147 + round(10 * math.sin(time * 0.8 + i))
                y = 117 + (i * 77 + round(time * 16)) % 288
                draw.ellipse((x, y, x + 3, y + 3), fill="#d3c888")
            if "path lights" in self.action:
                for x, y in ((177, 537), (551, 508), (713, 508), (1152, 537)):
                    glow(stage, x, y, 92, "#f6b26a", 54)
                    draw.rounded_rectangle(
                        (x - 12, y - 7, x + 12, y + 9), 4, fill="#efc17c", outline=INK, width=2
                    )
        else:
            for i in range(5):
                x = 173 + i * 217 + round(11 * math.sin(time * 0.7 + i))
                y = 331 + (i * 43 - round(time * 17)) % 155
                draw.ellipse((x, y, x + 3, y + 3), fill="#c29d86")

    def signal_prop(self, stage: Image.Image, time: float, phase: float) -> None:
        if "switch" in self.action:
            x, y = 799, 485
            locked = ease((phase - 0.54) / 0.18)
            angle = (1 - locked) * (0.55 + 0.52 * math.sin(time * 10)) - 0.30 * locked
            tip = (x + round(68 * math.sin(angle)), y - round(68 * math.cos(angle)))
            draw = ImageDraw.Draw(stage)
            draw.rounded_rectangle(
                (x - 16, y + 28, x + 18, 609), 8, fill="#5f6974", outline=INK, width=5
            )
            draw.rounded_rectangle(
                (x - 59, y - 15, x + 57, y + 58), 12, fill="#273e57", outline=INK, width=5
            )
            draw.line((x, y, *tip), fill=INK, width=16)
            draw.line((x, y, *tip), fill="#cb865d", width=8)
            draw.ellipse(
                (tip[0] - 12, tip[1] - 12, tip[0] + 12, tip[1] + 12),
                fill="#efbd75",
                outline=INK,
                width=3,
            )
            draw.ellipse(
                (x + 26, y + 12, x + 45, y + 31),
                fill="#91e5a7" if locked > 0.8 else "#c76454",
                outline=INK,
                width=2,
            )
            return
        if not any(
            word in self.action for word in ("signal", "light", "lamp", "beacon", "lantern", "key")
        ):
            return
        x = 640 + round(5 * math.sin(time * 2.4))
        y = round(521 - 21 * ease(phase))
        if "flashing" in self.action:
            brightness = round(
                16 + 69 * max(0, *[1 - abs(time - onset) / 0.14 for onset in (0.44, 0.91, 1.38)])
            )
        else:
            brightness = round(42 + 20 * math.sin(time * 3.5))
        glow(stage, x, y - 39, 82, "#fbb85c", brightness)
        draw = ImageDraw.Draw(stage)
        draw.ellipse((x - 67, y - 2, x + 67, y + 17), fill="#293249")
        draw.rounded_rectangle(
            (x - 39, y - 17, x + 39, y + 4), 7, fill="#956048", outline=INK, width=4
        )
        draw.polygon(
            [(x - 32, y - 18), (x - 25, y - 77), (x + 24, y - 77), (x + 32, y - 18)],
            fill="#ffd889",
            outline=INK,
            width=4,
        )
        draw.line((x + 10, y - 24, x + 12, y - 69), fill="#e89756", width=4)
        draw.line((x - 15, y - 30, x - 13, y - 62), fill=CREAM, width=4)
        draw.polygon(
            [(x - 32, y - 74), (x, y - 94), (x + 32, y - 74)], fill="#704c52", outline=INK, width=3
        )

    def title_card(self, image: Image.Image, time: float) -> None:
        if not self.title or self.shot_number != 0 or time >= 1.45:
            return
        layer = Image.new("RGBA", image.size)
        draw = ImageDraw.Draw(layer)
        margin = round(self.size[0] * 0.045)
        alpha = round(230 * min(1, time * 8, (1.45 - time) * 5))
        badge_width = round(self.size[0] * 0.32)
        draw.rounded_rectangle(
            (margin, margin, badge_width, margin + 45), 12, fill=(16, 23, 44, alpha * 3 // 4)
        )
        draw.text(
            (margin + 16, margin + 10), self.title[:38], font=self.font, fill=(255, 243, 219, alpha)
        )
        image.alpha_composite(layer)

    def frame(self, index: int) -> Image.Image:
        time = index / self.fps
        phase = index / max(1, self.count - 1)
        stage = self.background.copy()
        self.environmental_motion(stage, time)
        cast = self.cast_positions(phase)
        for i, (actor, x, direction) in enumerate(cast):
            cue, speaking = mouth_cue(self.lines, actor, time)
            if speaking:
                self.mouth_shapes[actor].add(cue)
            beat = math.sin(time * 3.1 + i * 1.1)
            emphasis = abs(math.sin(time * 5.2 + i)) * 0.48 if speaking else 0.09
            if any(word in self.action for word in ("point", "reach", "wave", "celebrate", "tap")):
                emphasis += 0.46 * ease(phase) * math.sin(math.pi * phase)
            if "switch" in self.action and self.bible.characters[actor]["kind"] == "robot":
                emphasis += 0.85 * ease((phase - 0.25) / 0.31) * (1 - ease((phase - 0.74) / 0.2))
            blink = (time + i * 0.87 + self.seed % 5 * 0.08) % 3.17 < 0.075
            expressions = self.shot["character_expression"]
            expression = (
                expressions.get(actor, "curious") if isinstance(expressions, dict) else expressions
            )
            art = self.bible.draw_pose(
                actor,
                cue=cue,
                beat=beat,
                blink=blink,
                gesture=emphasis,
                direction=int(direction),
                expression=expression,
                profile=self.camera == "Over-the-Shoulder" and actor != self.focus,
            )
            ratio = 0.92 if len(cast) > 2 else 1.12
            if self.bible.characters[actor]["kind"] == "robot":
                ratio *= 0.77
            art = art.resize(
                (round(art.width * ratio), round(art.height * ratio)), Image.Resampling.BILINEAR
            )
            stage.alpha_composite(art, (x - art.width // 2, 630 - art.height + round(3 * beat)))
        self.signal_prop(stage, time, phase)
        frame = self.camera_crop(stage, phase, cast)
        self.title_card(frame, time)
        return frame.convert("RGB")

    def keyframe(self, path: Path) -> None:
        self.frame(min(self.count - 1, round(self.count * 0.37))).save(path, format="PNG")
