from __future__ import annotations

import hashlib

import pytest

from scripts import youtube_upload


def make_spec(tmp_path):
    video = tmp_path / "video.mp4"
    data = bytes.fromhex("0000002066747970") + bytes(60)
    video.write_bytes(data)
    return data, {
        "videoFile": str(video),
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
        "resume": False,
        "simulation": True,
        "sessionUrl": None,
        "accessToken": None,
    }


def test_simulation_uses_a_resume_probe_without_an_https_connection(tmp_path, monkeypatch):
    _, spec = make_spec(tmp_path)
    progress = []

    def network(*_args, **_kwargs):
        pytest.fail("Simulation attempted to open HTTPS.")

    monkeypatch.setattr(youtube_upload.http.client, "HTTPSConnection", network)
    result = youtube_upload.run(spec, emit=progress.append)
    assert result == {
        "simulation": True,
        "sha256": spec["sha256"],
        "visibility": "private",
        "probes": 1,
    }
    assert progress[0]["bytesSent"] == spec["size"] // 2


def test_resume_probes_before_sending_only_the_remaining_bytes(tmp_path, monkeypatch):
    data, spec = make_spec(tmp_path)
    valid_uri = "https://youtube.googleapis.com/upload/youtube/v3/videos?upload_id=local-test"
    spec.update(simulation=False, resume=True, sessionUrl=valid_uri, accessToken="TEST_ONLY")
    calls = []

    def put(_host, _address, _token):
        def send(content_range, body):
            calls.append((content_range, body))
            if not body:
                return 308, "bytes=0-19", None
            return (
                201,
                None,
                {
                    "id": "AbcTest_012",
                    "snippet": {"channelId": youtube_upload.CHANNEL_ID},
                    "status": {"containsSyntheticMedia": True},
                },
            )

        return send

    monkeypatch.setattr(youtube_upload, "google_put", put)
    receipt = youtube_upload.run(spec, emit=lambda _: None)
    assert receipt["id"] == "AbcTest_012"
    assert calls == [
        (f"bytes */{len(data)}", b""),
        (f"bytes 20-{len(data) - 1}/{len(data)}", data[20:]),
    ]


def test_changed_file_and_untrusted_session_are_rejected_before_transfer(tmp_path, monkeypatch):
    _, spec = make_spec(tmp_path)

    def network(*_args, **_kwargs):
        pytest.fail("An invalid job attempted a transfer.")

    monkeypatch.setattr(youtube_upload, "google_put", network)
    spec.update(
        simulation=False,
        sessionUrl="https://example.invalid/upload/youtube/v3/videos?upload_id=bad",
        accessToken="TEST_ONLY",
    )
    with pytest.raises(youtube_upload.UploadProblem, match="session URL"):
        youtube_upload.run(spec)
    spec["sha256"] = "f" * 64
    with pytest.raises(youtube_upload.UploadProblem, match="hash"):
        youtube_upload.run(spec)
