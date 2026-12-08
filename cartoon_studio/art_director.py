"""Persistent original character rigs and background plates for the local engine."""

from __future__ import annotations

import hashlib
import json
import os
import random
import re
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont

SIZE = (1280, 720)
INK = "#172135"
CREAM = "#fff3db"
NAVY = "#111933"
COLOR = re.compile(r"#[0-9a-fA-F]{6}\Z")


def font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    windows_fonts = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    name = "segoeuib.ttf" if bold else "segoeui.ttf"
    for path in (str(windows_fonts / name), "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def tint(color: str, factor: float) -> tuple[int, int, int]:
    return tuple(min(255, round(chan * factor)) for chan in ImageColor.getrgb(color))


def gradient(top: str, bottom: str, size: tuple[int, int] = SIZE) -> Image.Image:
    # Build a one-pixel ramp and expand each row without interpolation artifacts.
    a, b = ImageColor.getrgb(top), ImageColor.getrgb(bottom)
    ramp = Image.new("RGB", (1, size[1]))
    ramp.putdata(
        [
            tuple(round(x + (y - x) * i / max(1, size[1] - 1)) for x, y in zip(a, b))
            for i in range(size[1])
        ]
    )
    return ramp.resize(size, Image.Resampling.NEAREST)


def glow(image: Image.Image, x: int, y: int, radius: int, color: str, strength: int = 85) -> None:
    layer = Image.new("RGBA", image.size)
    draw = ImageDraw.Draw(layer)
    rgb = ImageColor.getrgb(color)
    for size in range(radius, 0, -8):
        alpha = round(strength * (1 - size / radius) ** 2)
        draw.ellipse((x - size, y - size, x + size, y + size), fill=(*rgb, alpha))
    image.alpha_composite(layer)


def floor(draw: ImageDraw.ImageDraw, y: int) -> None:
    draw.polygon([(0, y), (1280, y), (1280, 720), (0, 720)], fill="#26364c")
    draw.rectangle((0, y, 1280, y + 14), fill="#435571")
    for line in range(y + 24, 730, 30):
        draw.line((0, line, 1280, line), fill="#374861", width=2)
    for x in range(-900, 2400, 180):
        draw.line(((x + 640) // 2, y, x, 720), fill="#141f36", width=3)


def plate(location: str, series: str) -> Image.Image:
    """Draw stable set plates with simple layered light, depth, and foreground detail."""
    image = gradient("#111a38", "#356379").convert("RGBA")
    draw = ImageDraw.Draw(image)
    rng = random.Random(location)
    for _ in range(76):
        x, y = rng.randint(0, 1278), rng.randint(10, 370)
        size = rng.choice((1, 1, 2))
        draw.ellipse((x, y, x + size, y + size), fill=rng.choice(("#8bb0be", "#b4d3d0", "#fae0ad")))
    draw.ellipse((950, 86, 1056, 192), fill="#d9e4cb")
    if location == "kitchen":
        image = gradient("#263951", "#87a9a2", SIZE).convert("RGBA")
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, 1280, 500), fill="#e5d7b7")
        draw.rectangle((0, 348, 1280, 520), fill="#a9c5bc")
        draw.rectangle((0, 518, 1280, 720), fill="#815d4b")
        draw.rectangle((0, 508, 1280, 528), fill="#f2d69b", outline=INK, width=5)
        for x in range(55, 1240, 190):
            draw.rectangle((x, 80, x + 155, 283), fill="#f1eee0", outline=INK, width=7)
            draw.rectangle((x + 13, 94, x + 142, 269), fill="#8fc2c6", outline="#fff3db", width=6)
            draw.line((x + 77, 96, x + 77, 268), fill="#fff3db", width=6)
        for x in range(35, 1240, 220):
            draw.rounded_rectangle((x, 316, x + 192, 507), 9, fill="#668471", outline=INK, width=7)
            draw.line((x + 12, 381, x + 180, 381), fill="#c4b88d", width=7)
            draw.ellipse((x + 84, 394, x + 107, 417), fill="#f3d594", outline=INK, width=3)
        draw.rectangle((0, 493, 1280, 517), fill="#91674e", outline=INK, width=5)
    elif location == "living_room":
        image = gradient("#33445b", "#91aaa3", SIZE).convert("RGBA")
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, 1280, 499), fill="#d2c8ad")
        draw.rectangle((0, 499, 1280, 720), fill="#69554b")
        draw.rectangle((86, 78, 433, 320), fill="#f4e9cc", outline=INK, width=9)
        draw.rectangle((105, 97, 414, 301), fill="#789da8", outline="#fff3db", width=6)
        draw.ellipse((315, 119, 371, 175), fill="#f6da9a")
        draw.rounded_rectangle((535, 367, 1199, 563), 47, fill="#3e7580", outline=INK, width=10)
        draw.rounded_rectangle((500, 434, 1230, 608), 48, fill="#437d85", outline=INK, width=10)
        draw.rounded_rectangle((553, 570, 601, 660), 12, fill="#523d38", outline=INK, width=6)
        draw.rounded_rectangle((1128, 570, 1176, 660), 12, fill="#523d38", outline=INK, width=6)
        draw.rectangle((122, 355, 323, 382), fill="#f1d18d", outline=INK, width=6)
        draw.rectangle((147, 275, 296, 349), fill="#28435a", outline=INK, width=5)
        draw.text((161, 288), "WILD", font=font(25, True), fill=CREAM)
    elif location == "backyard":
        image = gradient("#71a6c1", "#e3d399", SIZE).convert("RGBA")
        draw = ImageDraw.Draw(image)
        draw.ellipse((967, 72, 1081, 186), fill="#f7d982")
        for x, y, width in ((75, 270, 320), (832, 220, 410)):
            draw.rectangle((x, y, x + width, 530), fill="#e3c58f", outline=INK, width=7)
            draw.polygon(
                ((x - 28, y + 12), (x + width // 2, y - 120), (x + width + 28, y + 12)),
                fill="#8a594e",
                outline=INK,
            )
            for wx in (x + 55, x + width - 112):
                draw.rectangle((wx, y + 78, wx + 60, y + 158), fill="#88bdc1", outline=INK, width=5)
        draw.rectangle((0, 530, 1280, 720), fill="#78935e")
        draw.rectangle((0, 448, 1280, 488), fill="#d1b077", outline=INK, width=5)
        for x in range(0, 1300, 96):
            draw.rectangle((x, 448, x + 9, 545), fill="#9a744f", outline=INK, width=2)
        for x in (108, 1160):
            draw.rectangle((x, 345, x + 28, 530), fill="#694c39", outline=INK, width=4)
            for dx, dy, radius in ((-40, 8, 68), (35, -28, 75), (0, -85, 72)):
                draw.ellipse(
                    (x + dx - radius, 345 + dy - radius, x + dx + radius, 345 + dy + radius),
                    fill="#4f815e",
                    outline=INK,
                    width=4,
                )
    elif location == "news_studio":
        image = gradient("#172d46", "#456d7b", SIZE).convert("RGBA")
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 0, 1280, 536), fill="#1d354e")
        for x in (56, 866):
            draw.rounded_rectangle(
                (x, 70, x + 352, 369), 20, fill="#2e5e6c", outline="#e1b669", width=8
            )
            draw.rectangle((x + 17, 88, x + 335, 350), fill="#81a8a4")
            draw.text((x + 42, 112), "WILD WORLD", font=font(27, True), fill=CREAM)
            draw.text((x + 63, 159), "FIELD REPORT", font=font(19, True), fill="#f1d18d")
            for j in range(3):
                draw.line((x + 35, 228 + j * 22, x + 310, 228 + j * 22), fill="#d5e0d2", width=4)
        draw.rectangle((0, 520, 1280, 720), fill="#17273b")
        draw.polygon(((214, 459), (1066, 459), (1188, 651), (90, 651)), fill="#d2a55f", outline=INK)
        draw.polygon(
            ((250, 476), (1030, 476), (1104, 614), (179, 614)), fill="#355e69", outline=INK
        )
        draw.text((430, 523), "WILD WORLD NEWS", font=font(35, True), fill=CREAM)
    elif location == "historical_cutaway":
        image = gradient("#493c56", "#d49361", SIZE).convert("RGBA")
        draw = ImageDraw.Draw(image)
        draw.ellipse((899, 66, 1040, 207), fill="#f4d998")
        draw.rectangle((0, 494, 1280, 720), fill="#675a54")
        draw.polygon(
            ((0, 500), (0, 272), (145, 186), (289, 272), (289, 510)), fill="#667b75", outline=INK
        )
        draw.polygon(
            ((344, 500), (344, 250), (552, 115), (760, 250), (760, 500)),
            fill="#857c69",
            outline=INK,
        )
        draw.polygon(
            ((800, 500), (800, 295), (1008, 182), (1216, 295), (1216, 500)),
            fill="#576978",
            outline=INK,
        )
        for x in (77, 157, 423, 533, 879, 988, 1096):
            draw.rounded_rectangle((x, 324, x + 42, 423), 15, fill="#f2c87c", outline=INK, width=4)
        draw.rectangle((0, 485, 1280, 515), fill="#b48b5c", outline=INK, width=4)
    elif location == "depot":
        draw.polygon([(0, 180), (630, 62), (1280, 173), (1280, 550), (0, 550)], fill="#28304b")
        draw.polygon(
            [(0, 192), (630, 83), (1280, 182), (1280, 205), (630, 106), (0, 215)], fill="#4f526a"
        )
        for y in range(235, 520, 36):
            draw.line((0, y, 1280, y), fill="#39455c", width=2)
        for x in (105, 474, 860):
            box = (x, 190, x + 278, 441)
            draw.rounded_rectangle(box, radius=34, fill="#1e273e", outline="#667484", width=6)
            light = gradient("#955069", "#f9bc6e", (250, 220)).convert("RGBA")
            mask = Image.new("L", light.size)
            ImageDraw.Draw(mask).rounded_rectangle((0, 0, 249, 219), 23, fill=255)
            image.paste(light, (x + 14, 206), mask)
            for ix in (82, 170):
                draw.line((x + ix, 207, x + ix, 425), fill="#4c4054", width=6)
            draw.line((x + 16, 310, x + 262, 310), fill="#4c4054", width=6)
            draw.rectangle((x + 18, 408, x + 260, 428), fill="#a66b63")
        draw.ellipse((604, 89, 672, 157), fill="#d6ba82", outline="#17192d", width=5)
        draw.line((638, 111, 638, 124, 654, 128), fill=INK, width=4)
        floor(draw, 503)
        for x in (128, 537, 943):
            glow(image, x + 85, 454, 172, "#f2a758", 50)
    elif location == "garden":
        draw.rounded_rectangle(
            (67, 56, 1213, 552), radius=155, fill="#255368", outline="#7d9bb1", width=13
        )
        for x in range(179, 1190, 93):
            draw.line((x, 93, x, 515), fill="#518798", width=4)
        for y in (164, 258, 347):
            draw.line((83, y, 1197, y), fill="#6499a2", width=5)
        for i in range(160):
            x, y = rng.randrange(91, 1187), rng.randrange(112, 516)
            draw.line((x, y, x - 5, y + 13), fill=rng.choice(("#63959d", "#466b83")), width=1)
        for x in (77, 343, 836, 1050):
            draw.rectangle((x, 440, x + 165, 490), fill="#213b44", outline="#89a8a0", width=3)
            for i in range(5):
                a = x + 15 + i * 29
                draw.line((a, 461, a, 408 - rng.randrange(0, 20)), fill="#c2c966", width=4)
                draw.ellipse((a - 15, 414 - i % 2 * 7, a, 429 - i % 2 * 7), fill="#86a562")
                draw.ellipse((a, 405 + i % 2 * 8, a + 15, 417 + i % 2 * 8), fill="#9ec16a")
        floor(draw, 503)
    else:
        draw.polygon(
            [
                (0, 311),
                (209, 201),
                (367, 267),
                (562, 176),
                (776, 260),
                (994, 203),
                (1280, 313),
                (1280, 550),
                (0, 540),
            ],
            fill="#273d60",
        )
        draw.polygon(
            [(0, 360), (220, 276), (391, 350), (783, 256), (1280, 357), (1280, 564), (0, 514)],
            fill="#325069",
        )
        draw.rectangle((0, 377, 1280, 559), fill="#21425f")
        for _ in range(42):
            x, y = rng.randrange(0, 1240), rng.randrange(385, 518)
            draw.line((x, y, x + rng.randrange(16, 83), y), fill="#527985", width=2)
        draw.rectangle((0, 414, 1280, 438), fill="#324864")
        draw.rectangle((0, 411, 1280, 419), fill="#8499a7")
        for x in range(54, 1280, 132):
            draw.rounded_rectangle(
                (x, 420, x + 36, 519), radius=5, fill="#3e526d", outline="#657991", width=3
            )
        for x in (110, 1134):
            draw.line((x, 507, x, 306), fill="#182338", width=11)
            draw.polygon(
                [(x - 20, 324), (x - 26, 284), (x + 26, 284), (x + 19, 324)],
                fill="#ffbf6b",
                outline="#28324b",
                width=4,
            )
            draw.polygon([(x - 29, 284), (x, 265), (x + 30, 284)], fill="#243048")
            glow(image, x, 304, 122, "#ffb456", 100)
        floor(draw, 502)
    # Thin repeating edges and salt marks suggest paint texture without moving noise.
    details = ImageDraw.Draw(image, "RGBA")
    for _ in range(460):
        x, y = rng.randrange(1280), rng.randrange(720)
        details.point((x, y), fill=(237, 233, 207, rng.randint(25, 64)))
    return image.convert("RGB")


def mouth(draw: ImageDraw.ImageDraw, x: int, y: int, cue: str, human: bool) -> None:
    dark = "#3b2439" if human else "#101d32"
    if cue in {"X", "A"}:
        draw.arc((x - 17, y - 6, x + 17, y + 9), start=10, end=171, fill=dark, width=4)
        return
    width, height = {
        "B": (32, 12),
        "C": (35, 24),
        "D": (36, 34),
        "E": (25, 25),
        "F": (19, 24),
        "G": (25, 13),
        "H": (39, 14),
    }.get(cue, (30, 16))
    bounds = (x - width // 2, y - height // 2, x + width // 2, y + height // 2)
    draw.ellipse(bounds, fill=dark)
    if height >= 20:
        draw.arc(
            (bounds[0] + 3, y - 1, bounds[2] - 3, bounds[3] - 2), 17, 162, fill="#df7780", width=4
        )
    if cue in {"B", "G", "H"}:
        draw.line((x - width // 3, y - 2, x + width // 3, y - 2), fill=CREAM, width=3)


def character(
    spec: dict,
    cue: str = "X",
    beat: float = 0,
    blink: bool = False,
    gesture: float = 0,
    direction: int = 1,
    profile: bool = False,
    expression: str = "curious",
    style: str = "painted-cel",
) -> Image.Image:
    """Draw the same editable rig at every pose; per-frame joints and visemes move."""
    image = Image.new("RGBA", (300, 390))
    draw = ImageDraw.Draw(image)
    color, accent = spec["color"], spec["accent"]
    robot = spec["kind"] == "robot"
    animal = spec["kind"] == "hippo_hound"
    skin = spec.get("fur", spec.get("skin", "#d18965"))
    outlined = 5 if style == "painted-cel" else 3
    swing = round(14 * gesture)
    lift = round(51 * gesture)
    shadow = tint(color, 0.73)
    bright = tint(color, 1.13)
    draw.ellipse((55, 358, 249, 383), fill="#17203655")
    leg_y = 311 if robot else 295
    for x, dx in ((113, round(4 * beat)), (181, round(-4 * beat))):
        draw.rounded_rectangle(
            (x - 19 + dx, leg_y, x + 19 + dx, 354), 11, fill="#41516a", outline=INK, width=outlined
        )
        draw.rounded_rectangle(
            (x - 27 + dx, 342, x + 28 + dx, 367), 10, fill="#22314a", outline=INK, width=outlined
        )
    lo = 147 if robot else 156
    for x, dy in ((74, 3), (226, -lift)):
        end_x = x + (swing if x > 100 else -6)
        draw.line(
            (x, lo + 26, x + (9 if x > 100 else -9), 224 + dy // 2, end_x, 266 + dy),
            fill=INK,
            width=36,
            joint="curve",
        )
        draw.line(
            (x, lo + 26, x + (9 if x > 100 else -9), 224 + dy // 2, end_x, 266 + dy),
            fill=color,
            width=26,
            joint="curve",
        )
        draw.ellipse(
            (end_x - 15, 251 + dy, end_x + 16, 280 + dy),
            fill=accent if robot else skin,
            outline=INK,
            width=3,
        )
    draw.rounded_rectangle(
        (77, lo, 223, leg_y + 12), radius=33, fill=color, outline=INK, width=outlined
    )
    draw.rounded_rectangle((94, lo + 105, 208, leg_y + 3), radius=13, fill=shadow)
    if robot:
        draw.rounded_rectangle((105, 185, 194, 244), 14, fill="#212941", outline=accent, width=3)
        for i, dot in enumerate(("#72f2d1", "#71b6ee", "#f5b86b")):
            draw.ellipse((117 + i * 25, 211, 129 + i * 25, 223), fill=dot)
    elif animal:
        draw.ellipse((98, lo + 5, 144, lo + 35), fill=skin, outline=INK, width=3)
        draw.ellipse((162, lo + 5, 208, lo + 35), fill=skin, outline=INK, width=3)
        draw.ellipse((119, lo + 34, 177, lo + 75), fill=accent, outline=INK, width=3)
        draw.line((152, lo + 41, 152, leg_y - 7), fill=tint(skin, 0.76), width=7)
        draw.polygon([(95, lo + 5), (143, lo + 33), (133, lo + 61), (92, lo + 35)], fill=accent)
        draw.polygon([(199, lo + 6), (155, lo + 25), (167, lo + 58), (209, lo + 34)], fill=accent)
        draw.line((152, lo + 36, 152, leg_y - 7), fill=shadow, width=6)
        for y in range(lo + 52, leg_y - 11, 21):
            draw.ellipse((142, y, 147, y + 5), fill=INK)
    head_shift = round(beat * 3)
    head_top = 53 + head_shift
    if robot:
        draw.line((151, head_top + 10, 151, head_top - 23), fill=INK, width=7)
        draw.ellipse((141, head_top - 30, 161, head_top - 10), fill=accent, outline=INK, width=3)
        box = (76, head_top, 221, head_top + 112)
        draw.rounded_rectangle(box, 28, fill=bright, outline=INK, width=outlined)
        draw.rounded_rectangle(
            (91, head_top + 24, 209, head_top + 91), 22, fill="#233753", outline=INK, width=3
        )
        eye_color, pupil = "#a0fff4", None
    elif animal:
        ear = spec.get("ear", accent)
        draw.ellipse((67, head_top + 8, 116, head_top + 78), fill=skin, outline=INK, width=outlined)
        draw.ellipse(
            (186, head_top + 8, 235, head_top + 78), fill=skin, outline=INK, width=outlined
        )
        draw.ellipse(
            (82, head_top - 12, 218, head_top + 116), fill=skin, outline=INK, width=outlined
        )
        draw.ellipse((95, head_top + 55, 205, head_top + 106), fill=accent, outline=INK, width=3)
        draw.ellipse((137, head_top + 52, 168, head_top + 72), fill=ear, outline=INK, width=3)
        eye_color, pupil = CREAM, "#242139"
    else:
        draw.ellipse(
            (86, head_top - 11, 209, head_top + 120), fill="#563b53", outline=INK, width=outlined
        )
        draw.ellipse((98, head_top + 6, 206, head_top + 104), fill=skin, outline=INK, width=3)
        draw.ellipse((88, head_top + 47, 111, head_top + 67), fill=skin, outline=INK, width=3)
        draw.polygon(
            [
                (90, head_top + 37),
                (97, head_top + 7),
                (132, head_top - 3),
                (195, head_top + 4),
                (170, head_top + 38),
                (148, head_top + 20),
                (114, head_top + 49),
            ],
            fill="#563b53",
        )
        draw.line((104, head_top + 103, 192, head_top + 103), fill=accent, width=8)
        eye_color, pupil = CREAM, "#242139"
    eyes = (169,) if profile else (134, 174) if robot else (135, 170)
    eye_y = head_top + 52
    for x in eyes:
        if blink:
            draw.line((x - 10, eye_y, x + 10, eye_y + 1), fill=eye_color if robot else INK, width=4)
        else:
            draw.ellipse((x - 10, eye_y - 9, x + 10, eye_y + 8), fill=eye_color)
            if pupil:
                draw.ellipse((x + 1, eye_y - 5, x + 9, eye_y + 6), fill=pupil)
            elif style != "painted-cel":
                draw.ellipse((x - 3, eye_y - 4, x + 3, eye_y + 1), fill=CREAM)
        if expression in {"concerned", "surprised", "worried"}:
            draw.arc((x - 13, eye_y - 19, x + 12, eye_y - 5), 200, 325, fill=INK, width=3)
    mouth(draw, 159 if not profile else 178, head_top + 81, cue, not robot and not animal)
    return image if direction >= 0 else image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)


def atomic_image(image: Image.Image, path: Path) -> None:
    temporary = path.with_suffix(".pending.png")
    image.save(temporary, format="PNG")
    temporary.replace(path)


class CharacterBible:
    """Build versioned reference sheets from a fixed, frame-independent rig."""

    def __init__(self, config: dict, directory: Path, sprite_directory: Path | None = None):
        self.characters = config["characters"]
        self.locations = config["locations"]
        self.style = config.get("style", "painted-cel")
        if self.style not in {
            "painted-cel",
            "soft-dimensional",
            "dimensional-3d",
            "broadcast-cutout",
        }:
            raise ValueError("Choose painted-cel, soft-dimensional, or dimensional-3d.")
        if not 1 <= len(self.characters) <= 12 or not self.locations:
            raise ValueError(
                "Give the series between 1 and 12 characters and at least one location."
            )
        for identity, actor in self.characters.items():
            self.validate_id(identity)
            if (
                actor.get("kind") not in {"human", "robot", "hippo_hound", "voice_only"}
                or not actor.get("name")
                or not actor.get("voice_id")
            ):
                raise ValueError(
                    f"Character {identity} needs a human or robot rig, name, and voice ID."
                )
            for color in (actor.get("color"), actor.get("accent"), actor.get("skin", "#d18965")):
                if not isinstance(color, str) or not COLOR.fullmatch(color):
                    raise ValueError(f"Character {identity} contains an invalid palette color.")
        for identity in self.locations:
            self.validate_id(identity)
        source = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
        if self.style == "dimensional-3d":
            source += hashlib.sha256(
                Path(__file__).with_name("geometry3d.py").read_bytes()
            ).hexdigest()
        payload = json.dumps([self.characters, self.locations, self.style, source], sort_keys=True)
        self.identity = hashlib.sha256(payload.encode()).hexdigest()
        self.root = directory / self.identity[:16]
        self.root.mkdir(parents=True, exist_ok=True)
        self.backgrounds = {name: self.root / f"set-{name}.png" for name in self.locations}
        self.visible_characters = {
            name: actor for name, actor in self.characters.items() if actor["kind"] != "voice_only"
        }
        self.references = {name: self.root / f"cast-{name}.png" for name in self.visible_characters}
        requested_sprites = (
            Path(sprite_directory)
            if sprite_directory
            else Path(__file__).parent / "assets" / "characters"
        )
        self.sprite_root = requested_sprites / self.identity[:16]
        try:
            self.sprite_root.mkdir(parents=True, exist_ok=True)
        except OSError:
            fallback = (
                Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
                / "CartoonStudio"
                / "assets"
                / "characters"
                / self.identity[:16]
            )
            fallback.mkdir(parents=True, exist_ok=True)
            self.sprite_root = fallback
        self.sprites = {
            name: {
                state: self.sprite_root / name / f"{state}.png"
                for state in ("idle_closed", "idle_open", "gesture_closed", "gesture_open")
            }
            for name in self.visible_characters
        }

    @staticmethod
    def validate_id(identity: str) -> None:
        if not isinstance(identity, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,47}", identity):
            raise ValueError("Use short lowercase character and location IDs.")

    def draw_pose(
        self,
        identity: str,
        *,
        cue: str = "X",
        beat: float = 0,
        blink: bool = False,
        gesture: float = 0,
        direction: int = 1,
        profile: bool = False,
        expression: str = "curious",
        angle: float | None = None,
    ) -> Image.Image:
        actor = self.characters[identity]
        if actor["kind"] == "voice_only":
            raise ValueError(f"Voice-only character {identity} has no visual rig.")
        if self.style == "broadcast-cutout":
            style = "painted-cel"
        if self.style == "dimensional-3d":
            from .geometry3d import character_3d

            yaw = angle if angle is not None else 60 * direction if profile else None
            return character_3d(
                actor,
                cue=cue,
                beat=beat,
                blink=blink,
                gesture=gesture,
                direction=direction,
                expression=expression,
                angle=yaw,
            )
        return character(
            actor,
            cue=cue,
            beat=beat,
            blink=blink,
            gesture=gesture,
            direction=direction,
            profile=profile,
            expression=expression,
            style=self.style,
        )

    def prepare(self, series: str) -> dict:
        for identity, file in self.backgrounds.items():
            if not file.is_file():
                atomic_image(plate(identity, series), file)
        for identity, file in self.references.items():
            if file.is_file():
                continue
            actor = self.characters[identity]
            sheet = Image.new("RGBA", (1260, 510), "#192946")
            draw = ImageDraw.Draw(sheet)
            draw.text((42, 29), actor["name"].upper(), font=font(34, True), fill=CREAM)
            poses = (
                ("Front", 1, 0, "X"),
                ("Side", 1, 90, "X"),
                ("Three-quarter", -1, 28, "X"),
                ("Speaking", 1, 14, "D"),
            )
            for i, (label, direction, angle, cue) in enumerate(poses):
                x = 34 + i * 305
                draw.rounded_rectangle((x, 89, x + 278, 446), 16, fill="#263b59")
                art = self.draw_pose(
                    identity, cue=cue, direction=direction, profile=angle == 90, angle=angle
                )
                sheet.alpha_composite(art.resize((260, 338), Image.Resampling.LANCZOS), (x + 9, 99))
                draw.text((x + 13, 459), label, font=font(21), fill=CREAM)
            atomic_image(sheet, file)
        for identity, states in self.sprites.items():
            folder = states["idle_closed"].parent
            folder.mkdir(parents=True, exist_ok=True)
            poses = {
                "idle_closed": ("X", 0.0),
                "idle_open": ("D", 0.0),
                "gesture_closed": ("X", 0.62),
                "gesture_open": ("D", 0.62),
            }
            for state, (cue, gesture) in poses.items():
                file = states[state]
                valid = False
                if file.is_file():
                    try:
                        with Image.open(file) as saved:
                            valid = (
                                saved.mode == "RGBA"
                                and saved.size == (300, 390)
                                and saved.getchannel("A").getextrema()[0] == 0
                            )
                    except (OSError, ValueError):
                        valid = False
                if not valid:
                    atomic_image(self.draw_pose(identity, cue=cue, gesture=gesture), file)
        report = {
            "id": self.identity,
            "style": self.style,
            "characters": {key: str(value) for key, value in self.references.items()},
            "locations": {key: str(value) for key, value in self.backgrounds.items()},
            "sprites": {
                key: {state: str(file) for state, file in states.items()}
                for key, states in self.sprites.items()
            },
            "voice_only": [
                key for key, actor in self.characters.items() if actor["kind"] == "voice_only"
            ],
        }
        (self.root / "bible.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        return report
