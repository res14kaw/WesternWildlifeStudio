from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from scripts.media_audit import audit_media, run_media, sha256, tool_path

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def codec_tools():
    ffmpeg = tool_path("ffmpeg", ROOT)
    ffprobe = tool_path("ffprobe", ROOT)
    assert ffmpeg and ffprobe, "The Studio media gate tests require FFmpeg and FFprobe."
    return ffmpeg, ffprobe


def render_fixture(
    folder: Path, ffmpeg: str, *, black=False, silent=False, no_audio=False, black_hold=None
):
    file = folder / "sample.mp4"
    color = "0x101823" if not black else "black"
    picture = f"color={color}:s=1080x1920:r=30:d=3"
    args = [ffmpeg, "-v", "error", "-nostdin", "-f", "lavfi", "-i", picture]
    if not no_audio:
        source = "anullsrc=r=48000:cl=stereo" if silent else "sine=f=440:r=48000"
        args += ["-f", "lavfi", "-i", source, "-c:a", "aac", "-ac", "2"]
    if black_hold:
        start, end = black_hold
        args += ["-vf", f"drawbox=color=black:t=fill:enable='between(t,{start},{end})'"]
    result = run_media(
        [*args, "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-t", "3", str(file)],
        timeout=25,
    )
    assert result.returncode == 0, result.stderr
    receipt = folder / "render receipt.json"
    receipt.write_text(
        json.dumps(
            {
                "width": 1080,
                "height": 1920,
                "frameRate": 30,
                "videoFrames": 90,
                "actualDuration": 3,
                "sha256": sha256(file),
                "compositionId": "UniversalShort",
                "productionMode": "universal_studio",
                "format": "short",
                "fullDecode": True,
            }
        ),
        encoding="utf-8",
    )
    return file, receipt


def failure_names(outcome):
    return [item["name"] for item in outcome["checks"] if not item["passed"]]


def test_accepts_dark_static_nonblack_scene_with_audio(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0])
    outcome = audit_media(file, receipt, ROOT, ffmpeg=codec_tools[0], ffprobe=codec_tools[1])
    assert outcome["passed"], outcome
    assert outcome["sha256"] == sha256(file)
    assert outcome["compositionId"] == "UniversalShort"
    assert outcome["videoFrames"] == 90


@pytest.mark.parametrize(
    ("scenario", "failure"),
    [
        ({"silent": True}, "Non-silent audio"),
        ({"black": True}, "Black frames"),
        ({"black_hold": (0.9, 1.95)}, "Black frames"),
        ({"black_hold": (1.95, 3)}, "Black frames"),
        ({"no_audio": True}, "MP4 streams"),
    ],
)
def test_rejects_empty_audio_and_real_black_holds(tmp_path, codec_tools, scenario, failure):
    file, receipt = render_fixture(tmp_path, codec_tools[0], **scenario)
    outcome = audit_media(file, receipt, ROOT, ffmpeg=codec_tools[0], ffprobe=codec_tools[1])
    assert not outcome["passed"]
    assert failure_names(outcome) == [failure]


def test_accepts_brief_black_transition(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0], black_hold=(1.3, 1.5))
    outcome = audit_media(file, receipt, ROOT, ffmpeg=codec_tools[0], ffprobe=codec_tools[1])
    assert outcome["passed"], outcome


def test_cli_rejects_mismatched_hash_and_emits_sanitized_receipt_only(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0])
    body = json.loads(receipt.read_text(encoding="utf-8"))
    body["sha256"] = "0" * 64
    receipt.write_text(json.dumps(body), encoding="utf-8")
    proc = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts/studio_auditor.py"),
            "--media",
            str(file),
            "--receipt",
            str(receipt),
        ],
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )
    data = json.loads(proc.stdout)
    assert proc.returncode == 1
    assert data["sha256"] == sha256(file)
    assert failure_names(data) == ["Remotion receipt"]
    assert "SHA-256" in data["checks"][0]["detail"]
    assert not proc.stderr and str(tmp_path) not in proc.stdout


def test_conflicting_composition_identity_is_rejected(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0])
    body = json.loads(receipt.read_text(encoding="utf-8"))
    body["compositionId"] = "WildlifeShort"
    receipt.write_text(json.dumps(body), encoding="utf-8")
    outcome = audit_media(file, receipt, ROOT)
    assert failure_names(outcome) == ["Remotion receipt"]
    assert "sha256" not in outcome
