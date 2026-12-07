"""A small CPU 3D character stage with lit solids and a per-pixel depth buffer."""

from __future__ import annotations

import math
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from PIL import Image, ImageColor

WIDTH, HEIGHT = 300, 390
AA = 1.2
RGB = tuple[int, int, int]
Point = tuple[float, float, float]
MOUTHS = {
    "X": (13, 1.5),
    "A": (13, 1.4),
    "B": (16, 4.5),
    "C": (16, 8),
    "D": (17, 12),
    "E": (10, 10),
    "F": (7, 9),
    "G": (12, 4),
    "H": (18, 5),
}


def unit(vector: tuple[float, float, float]) -> np.ndarray:
    values = np.asarray(vector, dtype=np.float32)
    return values / np.linalg.norm(values)


KEY_LIGHT = unit((-0.54, -0.65, 0.57))
FILL_LIGHT = unit((0.80, -0.18, 0.54))
HALFWAY = unit((-0.54, -0.65, 1.57))
UNIT_ARRAY = np.eye(3, dtype=np.float32)


@lru_cache(maxsize=96)
def rgb(color: str) -> RGB:
    return ImageColor.getrgb(color)


def tint(color: str, amount: float, toward: str = "#ffffff") -> RGB:
    return tuple(round(a * (1 - amount) + b * amount) for a, b in zip(rgb(color), rgb(toward)))


@dataclass(frozen=True)
class Part:
    center: Point
    radii: Point
    paint: str | RGB
    shine: float
    emission: float
    axis: Point | None = None

    def project(self, rotation: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        center = rotation @ np.asarray(self.center, dtype=np.float32)
        radii = np.asarray(self.radii, dtype=np.float32)
        if self.axis is None:
            basis = rotation * radii
            spread = np.sqrt(np.sum(basis * basis, axis=1))
            quadratic = (rotation / (radii * radii)) @ rotation.T
        else:
            along = rotation @ unit(self.axis)
            axial = np.outer(along, along)
            base, length, _ = radii * radii
            spread = np.sqrt(base + (length - base) * along * along)
            quadratic = UNIT_ARRAY / base + (1 / length - 1 / base) * axial
        return center, spread, quadratic


class Stage:
    def __init__(self, yaw: float):
        radians = math.radians(yaw)
        sine, cosine = math.sin(radians), math.cos(radians)
        self.rotation = np.asarray(
            ((cosine, 0, sine), (0, 1, 0), (-sine, 0, cosine)), dtype=np.float32
        )
        self.width, self.height = round(WIDTH * AA), round(HEIGHT * AA)
        self.xs = (np.arange(self.width, dtype=np.float32) + 0.5) / AA - WIDTH / 2
        self.ys = (np.arange(self.height, dtype=np.float32) + 0.5) / AA
        self.depth = np.full((self.height, self.width), -np.inf, dtype=np.float32)
        self.pixels = np.zeros((self.height, self.width, 4), dtype=np.uint8)
        self.parts: list[Part] = []

    def solid(
        self,
        x: float,
        y: float,
        z: float,
        rx: float,
        ry: float,
        rz: float,
        paint: str | RGB,
        shine: float = 0.08,
        emission: float = 0,
    ) -> None:
        self.parts.append(Part((x, y, z), (rx, ry, rz), paint, shine, emission))

    def limb(
        self, start: Point, end: Point, radius: float, paint: str | RGB, shine: float = 0.06
    ) -> None:
        direction = tuple(b - a for a, b in zip(start, end))
        center = tuple((a + b) / 2 for a, b in zip(start, end))
        half = math.sqrt(sum(value * value for value in direction)) / 2
        if half < 0.01:
            self.solid(*center, radius, radius, radius, paint, shine)
        else:
            self.parts.append(
                Part(center, (radius, half + radius * 0.8, radius), paint, shine, 0, direction)
            )

    def finish(self) -> Image.Image:
        shadow = np.exp(
            -((self.xs[np.newaxis, :] / 65) ** 2 + ((self.ys[:, np.newaxis] - 368) / 8) ** 2) * 1.4
        )
        self.pixels[:, :, :3] = (15, 24, 43)
        self.pixels[:, :, 3] = (shadow * 92).astype(np.uint8)
        projected = [(part, *part.project(self.rotation)) for part in self.parts]
        # Front-to-back ordering avoids shading the portions covered by nearer solids.
        projected.sort(key=lambda item: float(item[1][2] + item[2][2]), reverse=True)
        for part, center, spread, quadratic in projected:
            self.draw(part, center, spread, quadratic)
        image = Image.fromarray(self.pixels, mode="RGBA")
        return image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)

    def draw(self, part: Part, center: np.ndarray, spread: np.ndarray, q: np.ndarray) -> None:
        cx, cy, cz = center
        rx, ry, _ = spread
        left = max(0, math.floor((cx - rx + WIDTH / 2) * AA))
        right = min(self.width, math.ceil((cx + rx + WIDTH / 2) * AA))
        top = max(0, math.floor((cy - ry) * AA))
        bottom = min(self.height, math.ceil((cy + ry) * AA))
        if left >= right or top >= bottom:
            return

        # Orthographic rays point straight along camera Z. Intersect each ray with
        # the ellipsoid quadratic and keep the front intersection in the Z-buffer.
        x = self.xs[left:right][np.newaxis, :] - cx
        y = self.ys[top:bottom, np.newaxis] - cy
        b = q[0, 2] * x + q[1, 2] * y
        c = q[0, 0] * x * x + 2 * q[0, 1] * x * y + q[1, 1] * y * y - 1
        discriminant = b * b - q[2, 2] * c
        surface = (np.sqrt(np.maximum(discriminant, 0)) - b) / q[2, 2]
        z_buffer = self.depth[top:bottom, left:right]
        visible = (discriminant >= 0) & (cz + surface > z_buffer)
        rows, columns = np.nonzero(visible)
        if not len(rows):
            return
        zz = surface[rows, columns]
        z_buffer[rows, columns] = cz + zz
        directions = np.column_stack((x[0, columns], y[rows, 0], zz)) @ q
        length = np.sqrt(np.sum(directions * directions, axis=1, keepdims=True))
        normals = directions / np.maximum(length, 1e-8)
        sun = np.maximum(normals @ KEY_LIGHT, 0)
        fill = np.maximum(normals @ FILL_LIGHT, 0)
        shine = np.maximum(normals @ HALFWAY, 0) ** 25 * part.shine
        light = (0.47 + 0.48 * sun + 0.16 * fill) * (1 - part.emission) + part.emission
        pigment = rgb(part.paint) if isinstance(part.paint, str) else part.paint
        color = light[:, np.newaxis] * pigment + fill[:, np.newaxis] * (3, 8, 12)
        color += shine[:, np.newaxis] * (255, 227, 183)
        destination = self.pixels[top:bottom, left:right]
        destination[rows, columns, :3] = np.clip(color, 0, 255).astype(np.uint8)
        destination[rows, columns, 3] = 255


def body(
    stage: Stage, robot: bool, coat: str, accent: str, skin: str, lift: float, stride: float
) -> None:
    joint = "#3b4d66"
    boot = "#263a55"
    for side in (-1, 1):
        x = side * 34
        step = side * stride * 5
        stage.limb((x, 282, 0), (x + step, 345, 1), 17, joint)
        stage.solid(x + step, 350, 13, 25, 16, 31, boot, 0.1)
        stage.solid(x + step, 358, 15, 24, 7, 28, "#192940")
        arm = lift if side == 1 else lift * 0.14
        shoulder = (side * 50, 189, 0)
        elbow = (side * (68 + arm * 4), 222 - arm * 18, 11 + arm * 6)
        wrist = (side * (78 + arm * 14), 254 - arm * 53, 18 + arm * 11)
        stage.limb(shoulder, elbow, 16, coat)
        stage.limb(elbow, wrist, 14, joint if robot else coat)
        stage.solid(*wrist, 13, 13, 12, accent if robot else skin, 0.16 if robot else 0.05)
        if robot:
            xw, yw, zw = wrist
            stage.limb((xw - 8, yw + 4, zw), (xw - 6, yw + 14, zw + 10), 5, accent)
            stage.limb((xw + 8, yw + 4, zw), (xw + 6, yw + 14, zw + 10), 5, accent)
    stage.solid(0, 233, 0, 64, 73, 37 if robot else 32, coat, 0.18 if robot else 0.08)
    if robot:
        stage.solid(0, 228, 33, 43, 29, 9, "#263c56", 0.22)
        for x, light in ((-19, "#78ecd3"), (0, accent), (19, "#8fc3ff")):
            stage.solid(x, 229, 42, 6, 6, 3, light, emission=0.67)
        for x in (-48, 48):
            stage.solid(x, 242, 19, 6, 6, 3, tint(coat, 0.2))
    else:
        stage.solid(0, 166, 4, 21, 25, 20, skin, 0.04)
        stage.limb((-32, 174, 32), (-3, 199, 34), 8, accent)
        stage.limb((33, 173, 32), (5, 199, 34), 8, accent)
        stage.limb((0, 207, 34), (0, 279, 25), 3.7, tint(coat, 0.42, "#322345"))
        for y, z in ((219, 37), (240, 37), (259, 35), (276, 31)):
            stage.solid(0, y, z, 4, 4, 3, "#f8d997", 0.28)


def face(
    stage: Stage,
    robot: bool,
    coat: str,
    accent: str,
    skin: str,
    y: float,
    cue: str,
    blink: bool,
    expression: str,
) -> None:
    hair = "#563d57"
    if robot:
        stage.limb((0, y - 45, 0), (0, y - 83, 0), 4, "#34465f", 0.21)
        stage.solid(0, y - 85, 0, 10, 10, 10, accent, 0.3)
        stage.solid(0, y, 0, 73, 58, 49, coat, 0.25)
        for side in (-1, 1):
            stage.solid(side * 67, y - 2, 0, 13, 23, 18, tint(coat, 0.35, "#213050"), 0.22)
            stage.solid(side * 73, y - 2, 0, 10, 18, 14, accent, 0.23)
        stage.solid(0, y + 5, 34, 55, 38, 17, "#21344b", 0.25)
    else:
        stage.solid(0, y - 7, -12, 64, 65, 50, hair, 0.14)
        stage.solid(0, y + 2, 4, 58, 58, 46, skin, 0.04)
        for side in (-1, 1):
            stage.solid(side * 53, y + 9, 12, 13, 17, 14, skin)
            stage.solid(side * 60, y + 10, 19, 5, 8, 5, tint(skin, 0.3, "#9a4f62"))
        stage.limb((-43, y - 22, 32), (-29, y - 47, 32), 13, hair, 0.13)
        stage.limb((-30, y - 43, 40), (17, y - 33, 46), 12, hair, 0.12)
        stage.limb((-6, y - 48, 33), (40, y - 32, 36), 14, hair, 0.12)
        stage.limb((9, y - 46, 43), (33, y - 42, 46), 3, tint(hair, 0.13, "#e39576"), 0.09)
        stage.solid(0, y + 12, 48, 7, 8, 9, skin, 0.04)
        for side in (-1, 1):
            stage.solid(side * 32, y + 18, 38, 10, 4, 3, tint(skin, 0.33, "#f98185"), 0.03)

    brow = 7 if expression in {"concerned", "surprised", "worried"} else 1
    for side in (-1, 1):
        x, yy, z = side * 22, y - 2, 48 if robot else 45
        if not robot:
            stage.limb((x - 11, yy - 16 - brow, 42), (x + 10, yy - 18 - brow, 43), 3, hair)
        if blink:
            stage.solid(x, yy + 1, z, 10, 2.2, 3.5, "#95eee6" if robot else hair, emission=0.35)
        else:
            eye_color = "#a2fff5" if robot else "#fff7df"
            stage.solid(
                x, yy, z, 11, 9 + brow * 0.22, 5, eye_color, emission=0.8 if robot else 0.17
            )
            if not robot:
                stage.solid(x + 2, yy + 1, z + 5, 4.5, 5.5, 2, "#293047", 0.1)
                stage.solid(x + 1, yy - 1, z + 6.8, 1.5, 1.5, 1, "#fffcdb", emission=0.75)

    rx, ry = MOUTHS.get(cue, MOUTHS["X"])
    mouth_y, mouth_z = y + 25, 47 if robot else 45
    if robot and cue in {"X", "A"}:
        stage.solid(0, mouth_y, mouth_z + 2, rx, 2, 3, "#9cfff0", emission=0.77)
    else:
        dark = "#182337" if robot else "#493046"
        if robot:
            stage.solid(0, mouth_y, mouth_z + 1, rx + 1.6, ry + 1.6, 3.1, "#58b9bb", emission=0.26)
        elif ry > 2:
            stage.solid(
                0, mouth_y, mouth_z - 0.8, rx + 1.5, ry + 1, 3.6, tint(skin, 0.4, "#ad566f")
            )
        stage.solid(0, mouth_y, mouth_z + 1, rx, ry, 3.7, dark)
        if cue in {"B", "G", "H"}:
            stage.solid(
                0,
                mouth_y - 2,
                mouth_z + 4.6,
                rx * 0.62,
                1.7,
                1.6,
                "#9cfff0" if robot else "#fff4d8",
                emission=0.57 if robot else 0.12,
            )
        if ry >= 7:
            stage.solid(
                0,
                mouth_y + ry * 0.43,
                mouth_z + 4.6,
                rx * 0.54,
                ry * 0.26,
                1.4,
                "#66c9cc" if robot else "#db8290",
                emission=0.37 if robot else 0,
            )


def character_3d(
    spec: dict,
    cue: str = "X",
    beat: float = 0,
    blink: bool = False,
    gesture: float = 0,
    direction: int = 1,
    expression: str = "curious",
    angle: float | None = None,
) -> Image.Image:
    """Render one 300×390 RGBA pose from the same original solid character rig."""
    phase = max(-1.0, min(1.0, float(beat)))
    lift = max(0.0, min(1.2, float(gesture)))
    yaw = (19 + phase * 5 if angle is None else float(angle)) * (-1 if direction < 0 else 1)
    stage = Stage(yaw)
    is_robot = spec["kind"] == "robot"
    coat, accent = spec["color"], spec["accent"]
    skin = spec.get("skin", "#d18965")
    body(stage, is_robot, coat, accent, skin, lift, phase)
    face(stage, is_robot, coat, accent, skin, 111 + phase * 3, cue, blink, expression)
    return stage.finish()
