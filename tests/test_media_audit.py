from __future__ import annotations

import json
import math
import subprocess
import sys
from array import array
from pathlib import Path

import pytest

from scripts.media_audit import (
    audit_media,
    check_timed_breaks,
    inspect_streams,
    kids_dialogue_cues,
    render_identity,
    run_media,
    sha256,
    spoken_cue_score,
    tool_path,
    verify_visual_cuts,
)

ROOT = Path(__file__).resolve().parents[1]


def kids_story_receipt() -> dict:
    def line(speaker: str, frame: int) -> dict:
        return {
            "speaker": speaker,
            "text": "Count with me.",
            "fromFrame": frame,
            "spokenFrames": 24,
            "durationSeconds": 0.8,
            "mouthCues": [
                {"start": 0, "end": 0.12, "value": "X"},
                {"start": 0.12, "end": 0.65, "value": "D"},
                {"start": 0.65, "end": 0.8, "value": "X"},
            ],
        }

    return {
        "kidsStoryVerification": 1,
        "compositionId": "KidsStory",
        "productionMode": "kids_story",
        "format": "long",
        "frameRate": 30,
        "width": 1920,
        "height": 1080,
        "videoFrames": 90,
        "actualDuration": 3,
        "sha256": "a" * 64,
        "fullDecode": True,
        "kidsTimeline": {
            "format": {"width": 1920, "height": 1080, "fps": 30},
            "durationInFrames": 90,
            "scenes": [
                {
                    "id": "count",
                    "startFrame": 0,
                    "durationInFrames": 90,
                    "lines": [line("pip", 6), line("luma", 42)],
                }
            ],
        },
    }


def test_kids_story_receipt_accepts_covered_exact_timing_and_both_speakers():
    proof = kids_story_receipt()
    assert render_identity(proof) == ("a" * 64, "KidsStory", 1920, 1080, 90, 3, 30)
    assert kids_dialogue_cues(proof, 90, 30) == [(200, 800), (1400, 800)]


def test_kids_story_rejects_nonanimated_or_overlapping_dialogue():
    proof = kids_story_receipt()
    first, second = proof["kidsTimeline"]["scenes"][0]["lines"]
    second["mouthCues"][1]["value"] = "X"
    with pytest.raises(ValueError, match="usable animated mouth"):
        kids_dialogue_cues(proof, 90, 30)
    second["mouthCues"][1]["value"] = "B"
    second["fromFrame"] = first["fromFrame"] + first["spokenFrames"] - 1
    with pytest.raises(ValueError, match="outside its scene"):
        kids_dialogue_cues(proof, 90, 30)


def test_full_range_420_is_accepted_for_kids_story_but_not_universal(monkeypatch, tmp_path):
    report = {
        "format": {"duration": "3.000"},
        "streams": [
            {
                "index": 0,
                "codec_type": "video",
                "codec_name": "h264",
                "width": 1920,
                "height": 1080,
                "pix_fmt": "yuvj420p",
                "avg_frame_rate": "30/1",
                "nb_frames": "90",
                "duration": "3.000",
            },
            {"index": 1, "codec_type": "audio", "codec_name": "aac", "duration": "3.000"},
        ],
    }

    def ffprobe_report(args, timeout):
        assert timeout == 30
        return subprocess.CompletedProcess(args, 0, json.dumps(report), "")

    monkeypatch.setattr("scripts.media_audit.run_media", ffprobe_report)
    args = ("ffprobe", tmp_path / "video.mp4", 1920, 1080, 90, 3, 30)
    assert inspect_streams(*args, broadcast=True, kids=True) == (0, 1, 3)
    with pytest.raises(ValueError, match="streams do not match"):
        inspect_streams(*args, broadcast=True)
    report["streams"][0]["pix_fmt"] = "yuv444p"
    with pytest.raises(ValueError, match="streams do not match"):
        inspect_streams(*args, broadcast=True, kids=True)


def test_encoded_speech_must_match_the_non_tonal_narration_stem():
    tone = array("h", (round(math.sin(i * 0.31) * 3000) for i in range(8000)))
    formants = array(
        "h",
        (
            round(900 * (math.sin(i * 0.35) + math.cos(i * (0.08 + i * 0.000057))))
            for i in range(8000)
        ),
    )
    assert spoken_cue_score(tone, tone, 75, 1200) == 0
    assert spoken_cue_score(formants, tone, 75, 1200) < 0.1
    assert spoken_cue_score(formants, formants, 75, 1200) > 0.99


def test_visual_cuts_distinguish_nonrepeating_offsets_and_reject_a_slow_hold():
    digest = "a" * 64
    clips = [
        {
            "sceneId": f"scene-{i}",
            "startFrame": i * 120,
            "endFrameExclusive": (i + 1) * 120,
            "kind": "clip",
            "signature": f"clip:{digest}@{i * 120}",
            "assetSha256": digest,
            "sourceStartFrame": i * 120,
            "sourceStartSeconds": i * 4,
            "sourceEndSeconds": (i + 1) * 4,
        }
        for i in range(2)
    ]
    assert verify_visual_cuts({"visualCuts": clips}, 240, 30) == (2, 4)
    repeated = [
        clips[0],
        {
            **clips[1],
            "signature": clips[0]["signature"],
            "sourceStartFrame": 0,
            "sourceStartSeconds": 0,
            "sourceEndSeconds": 4,
        },
    ]
    with pytest.raises(ValueError, match="repeat"):
        verify_visual_cuts({"visualCuts": repeated}, 240, 30)
    with pytest.raises(ValueError, match="four seconds"):
        verify_visual_cuts({"visualCuts": [{**clips[0], "endFrameExclusive": 240}]}, 240, 30)


def test_visual_receipt_v2_requires_verified_files_and_unique_scene_ids():
    first = {
        "sceneId": "scene-1",
        "startFrame": 0,
        "endFrameExclusive": 120,
        "kind": "illustration",
        "signature": "illustration:" + "a" * 64,
    }
    second = {
        "sceneId": "scene-2",
        "startFrame": 120,
        "endFrameExclusive": 240,
        "kind": "diagram",
        "signature": "diagram:" + "b" * 64,
        "assetSha256": "b" * 64,
    }
    assert verify_visual_cuts(
        {"visualReviewVersion": 1, "visualCuts": [first, second]}, 240, 30
    ) == (2, 4)
    current = {"visualReviewVersion": 2, "visualCuts": [first, second]}
    with pytest.raises(ValueError, match="verified local media file"):
        verify_visual_cuts(current, 240, 30)
    first["assetSha256"] = "a" * 64
    assert verify_visual_cuts(current, 240, 30) == (2, 4)
    second["sceneId"] = " scene-1 "
    with pytest.raises(ValueError, match="unique scene ID"):
        verify_visual_cuts(current, 240, 30)


@pytest.fixture(scope="module")
def codec_tools():
    ffmpeg = tool_path("ffmpeg", ROOT)
    ffprobe = tool_path("ffprobe", ROOT)
    assert ffmpeg and ffprobe, "The Studio media gate tests require FFmpeg and FFprobe."
    return ffmpeg, ffprobe


def render_fixture(
    folder: Path,
    ffmpeg: str,
    *,
    black=False,
    silent=False,
    no_audio=False,
    black_hold=None,
    width=1080,
    height=1920,
    fps=30,
    clipping=False,
):
    file = folder / "sample.mp4"
    color = "0x101823" if not black else "black"
    picture = f"color={color}:s={width}x{height}:r={fps}:d=3"
    args = [ffmpeg, "-v", "error", "-nostdin", "-f", "lavfi", "-i", picture]
    if not no_audio:
        source = "anullsrc=r=48000:cl=stereo" if silent else "sine=f=440:r=48000"
        args += ["-f", "lavfi", "-i", source, "-c:a", "aac", "-ac", "2"]
    if black_hold:
        start, end = black_hold
        args += ["-vf", f"drawbox=color=black:t=fill:enable='between(t,{start},{end})'"]
    if clipping:
        args += ["-af", "aformat=channel_layouts=stereo,volume=25,alimiter=limit=1:level=false"]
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
                "frameRate": 60 if fps == 60 else 30,
                "videoFrames": 180 if fps == 60 else 90,
                "actualDuration": 3,
                "sha256": sha256(file),
                "compositionId": "UniversalShort",
                "productionMode": "universal_studio",
                "format": "short",
                "fullDecode": True,
                **({"renderProfile": "universal-broadcast-v1"} if fps == 60 else {}),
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
        ({"black_hold": (1, 1.63)}, "Black frames"),
        ({"width": 720, "height": 1280}, "MP4 streams"),
        ({"fps": 24}, "MP4 streams"),
        ({"clipping": True}, "Audio peak"),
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


def test_timed_fades_allow_only_matching_black_intervals():
    breaks = [
        {"startFrame": 8970, "blackStartFrame": 9000, "blackEndFrame": 9030, "endFrame": 9060}
    ]
    proof = {"timedBreaks": breaks, "generatedMedia": {"audio": {"timedBreaks": breaks}}}
    assert check_timed_breaks(proof, 36000, 30, [(299.97, 301.07)]) == 1
    with pytest.raises(ValueError, match="differ"):
        check_timed_breaks(proof, 36000, 30, [(299.97, 301.07), (600, 605)])
    with pytest.raises(ValueError, match="outside"):
        check_timed_breaks(proof, 36000, 30, [(298, 301.07)])
    with pytest.raises(ValueError, match="soundtrack"):
        check_timed_breaks({"timedBreaks": breaks}, 36000, 30, [(299.97, 301.07)])


def test_broadcast_receipt_and_60fps_decode(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0], fps=60)
    outcome = audit_media(file, receipt, ROOT, ffmpeg=codec_tools[0], ffprobe=codec_tools[1])
    assert outcome["passed"], outcome
    assert (outcome["width"], outcome["height"], outcome["frameRate"]) == (1080, 1920, 60)
    assert outcome["videoFrames"] == 180


def test_cinematic_universal_profile_preserves_the_30fps_timeline(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0])
    proof = json.loads(receipt.read_text(encoding="utf-8"))
    proof["renderProfile"] = "universal-cinematic-v1"
    receipt.write_text(json.dumps(proof), encoding="utf-8")
    outcome = audit_media(file, receipt, ROOT, ffmpeg=codec_tools[0], ffprobe=codec_tools[1])
    assert outcome["passed"], outcome
    assert (outcome["frameRate"], outcome["videoFrames"]) == (30, 90)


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


def test_unknown_visual_receipt_version_is_a_nonfatal_warning(tmp_path, codec_tools):
    file, receipt = render_fixture(tmp_path, codec_tools[0])
    body = json.loads(receipt.read_text(encoding="utf-8"))
    body["visualReviewVersion"] = True
    receipt.write_text(json.dumps(body), encoding="utf-8")
    outcome = audit_media(file, receipt, ROOT)
    assert outcome["passed"], outcome
    assert outcome["warnings"] == ["Visual cut pacing"]
    pacing = [item for item in outcome["checks"] if item["name"] == "Visual cut pacing"]
    assert pacing[0]["warning"] is True
    assert "Unknown visual receipt version" in pacing[0]["detail"]


def test_ken_burns_subcuts_distinguish_camera_moves_for_one_asset():
    digest = "c" * 64
    moves = ["wide", "close-up-crop", "pan-left", "pan-right"]
    cuts = [
        {
            "sceneId": f"scene-1__kb{i}-{move}",
            "startFrame": i * 120,
            "endFrameExclusive": (i + 1) * 120,
            "kind": "photo",
            "signature": f"photo:{digest}#{move}",
            "assetSha256": digest,
            "cameraMove": move,
        }
        for i, move in enumerate(moves)
    ]
    assert verify_visual_cuts({"visualReviewVersion": 2, "visualCuts": cuts}, 480, 30) == (4, 4)
    repeated = [cuts[0], {**cuts[1], "signature": cuts[0]["signature"], "cameraMove": "wide"}]
    with pytest.raises(ValueError, match="repeat"):
        verify_visual_cuts({"visualReviewVersion": 2, "visualCuts": repeated}, 240, 30)
