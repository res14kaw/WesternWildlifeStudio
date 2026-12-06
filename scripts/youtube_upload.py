"""Stream bytes to a YouTube session already reserved by Western Wildlife Studio."""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import re
import stat
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

CHANNEL_ID = "UC0ylLr49b5EY8PB3Zy5uybg"
UPLOAD_PATH = "/upload/youtube/v3/videos"
CHUNK = 8 * 1024 * 1024
TRANSIENT_STATUS = {429, 500, 502, 503, 504}


class UploadProblem(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def report(payload: dict) -> None:
    print(json.dumps(payload, separators=(",", ":")), flush=True)


def session_parts(uri: str) -> tuple[str, str]:
    if (
        not isinstance(uri, str)
        or not 1 <= len(uri) <= 8192
        or "#" in uri
        or any(not 33 <= ord(char) <= 126 for char in uri)
    ):
        raise UploadProblem("invalid_upload_session", "The saved upload session URL is invalid.")
    try:
        parsed = urlsplit(uri)
        ids = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=64).get("upload_id", [])
    except ValueError:
        raise UploadProblem(
            "invalid_upload_session", "The saved upload session URL is invalid."
        ) from None
    if (
        parsed.scheme != "https"
        or parsed.netloc.casefold() not in {"www.googleapis.com", "youtube.googleapis.com"}
        or parsed.path != UPLOAD_PATH
        or len(ids) != 1
        or not re.fullmatch(r"[A-Za-z0-9._~-]+", ids[0])
    ):
        raise UploadProblem("invalid_upload_session", "The saved upload session URL is invalid.")
    return parsed.netloc, parsed.path + "?" + parsed.query


def google_put(host: str, address: str, token: str):
    def send(content_range: str, data: bytes) -> tuple[int, str | None, dict | None]:
        # A new connection per request makes a timeout safe to handle with a range probe.
        connection = http.client.HTTPSConnection(host, timeout=90)
        try:
            headers = {
                "Authorization": "Bearer " + token,
                "Content-Length": str(len(data)),
                "Content-Range": content_range,
            }
            if data:
                headers["Content-Type"] = "video/mp4"
            connection.request("PUT", address, body=data, headers=headers)
            with connection.getresponse() as response:
                resource = None
                if response.status in {200, 201}:
                    try:
                        resource = json.loads(response.read(512 * 1024 + 1))
                    except (UnicodeError, ValueError):
                        pass
                return response.status, response.getheader("Range"), resource
        finally:
            connection.close()

    return send


def file_identity(source) -> tuple[int, int]:
    info = os.fstat(source.fileno())
    if not stat.S_ISREG(info.st_mode):
        raise UploadProblem("invalid_export", "The export is not a regular MP4 file.")
    return info.st_size, info.st_mtime_ns


def require_unchanged(source, identity: tuple[int, int]) -> None:
    if file_identity(source) != identity:
        raise UploadProblem(
            "changed_file", "The MP4 changed during the transfer. Review its saved Private job."
        )


def transfer(
    source, identity: tuple[int, int], send, resume: bool, emit=report, wait=time.sleep
) -> tuple[dict, int]:
    size = identity[0]
    offset = failures = probes = 0
    while failures < 5:
        require_unchanged(source, identity)
        status_probe = resume or offset >= size
        if status_probe:
            body = b""
            request_range = f"bytes */{size}"
            probes += 1
        else:
            source.seek(offset)
            amount = min(CHUNK, size - offset)
            body = source.read(amount)
            if len(body) != amount:
                raise UploadProblem("changed_file", "The MP4 became unreadable during upload.")
            request_range = f"bytes {offset}-{offset + amount - 1}/{size}"
        try:
            status, received, resource = send(request_range, body)
        except (OSError, http.client.HTTPException):
            status, received, resource = 503, None, None
        if status in TRANSIENT_STATUS:
            failures += 1
            resume = True
            wait(0.3 * (2**failures))
            continue
        if status == 401:
            raise UploadProblem("oauth_retry", "Google’s access token expired during the transfer.")
        if status in {404, 410}:
            raise UploadProblem(
                "upload_session_expired",
                "The saved upload session expired. Check Studio for the exact upload before retrying.",
            )
        if status in {200, 201}:
            require_unchanged(source, identity)
            snippet = resource.get("snippet") if isinstance(resource, dict) else None
            video_id = resource.get("id") if isinstance(resource, dict) else None
            if (
                not isinstance(video_id, str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id)
                or (not isinstance(snippet, dict) or snippet.get("channelId") != CHANNEL_ID)
            ):
                raise UploadProblem(
                    "unconfirmed_upload",
                    "YouTube returned no verifiable video ID for this channel.",
                )
            return resource, probes
        if status != 308:
            raise UploadProblem(
                "upload_rejected", f"YouTube returned HTTP {status}. Check the existing upload job."
            )
        match = (
            re.fullmatch(r"bytes=0-(\d+)", received, flags=re.IGNORECASE)
            if received is not None
            else None
        )
        next_offset = int(match[1]) + 1 if match else 0
        if (received is not None and not match) or next_offset > size or next_offset < offset:
            raise UploadProblem("upload_range", "YouTube returned an invalid byte position.")
        failures = 0 if next_offset > offset else failures + 1
        offset = next_offset
        resume = offset == size
        emit({"kind": "progress", "bytesSent": offset, "totalBytes": size})
        if resume:
            wait(0.8)
    raise UploadProblem(
        "upload_interrupted", "YouTube did not confirm the upload. Retry the same Private job."
    )


def simulate_put(size: int):
    accepted = 0

    def send(content_range: str, body: bytes) -> tuple[int, str | None, dict | None]:
        nonlocal accepted
        if not body:
            assert content_range == f"bytes */{size}"
            assert 0 < accepted < size
            return 308, f"bytes=0-{accepted - 1}", None
        _, checkpoint = content_range.split(" ")
        start, rest = checkpoint.split("-")
        end, total = rest.split("/")
        assert int(start) == accepted and int(end) - int(start) + 1 == len(body)
        assert int(total) == size
        if accepted == 0:
            accepted = len(body) // 2
            return 503, None, None
        accepted += len(body)
        if accepted < size:
            return 308, f"bytes=0-{accepted - 1}", None
        return 201, None, {"id": "FAKE_SIM_00", "snippet": {"channelId": CHANNEL_ID}}

    return send


def run(spec: dict, emit=report) -> dict:
    if set(spec) != {
        "videoFile",
        "sha256",
        "size",
        "resume",
        "simulation",
        "sessionUrl",
        "accessToken",
    }:
        raise UploadProblem("invalid_export", "The internal upload input is invalid.")
    size, sha256 = spec["size"], spec["sha256"]
    if (
        not isinstance(spec["videoFile"], str)
        or not isinstance(sha256, str)
        or not re.fullmatch(r"[0-9a-f]{64}", sha256)
        or type(size) is not int
        or not 32 <= size <= 256 * (1024**3)
        or type(spec["simulation"]) is not bool
        or type(spec["resume"]) is not bool
    ):
        raise UploadProblem("invalid_export", "Select an exact completed MP4 before uploading.")
    video = Path(spec["videoFile"])
    if video.suffix.casefold() != ".mp4":
        raise UploadProblem("invalid_export", "Select an exact completed MP4 before uploading.")
    with video.open("rb") as source:
        identity = file_identity(source)
        if size != identity[0] or source.read(12)[4:8] != b"ftyp":
            raise UploadProblem("changed_file", "The MP4 does not match its saved upload identity.")
        source.seek(0)
        if hashlib.file_digest(source, "sha256").hexdigest() != sha256:
            raise UploadProblem("changed_file", "The MP4 differs from its render receipt hash.")
        require_unchanged(source, identity)
        if spec["simulation"]:
            if spec["sessionUrl"] is not None or spec["accessToken"] is not None or spec["resume"]:
                raise UploadProblem(
                    "invalid_request", "Simulation does not accept credentials or a cloud session."
                )
            _, probes = transfer(
                source, identity, simulate_put(size), False, emit=emit, wait=lambda _: None
            )
            return {"simulation": True, "sha256": sha256, "visibility": "private", "probes": probes}
        token = spec["accessToken"]
        if (
            not isinstance(token, str)
            or not 1 <= len(token) <= 8192
            or any(not 33 <= ord(char) <= 126 for char in token)
        ):
            raise UploadProblem("oauth_retry", "The access token was unavailable.")
        host, address = session_parts(spec["sessionUrl"])
        resource, _ = transfer(
            source, identity, google_put(host, address, token), spec["resume"], emit=emit
        )
        status = resource.get("status")
        return {
            "id": resource["id"],
            "snippet": {"channelId": CHANNEL_ID},
            "status": {
                "containsSyntheticMedia": status.get("containsSyntheticMedia")
                if isinstance(status, dict)
                else None
            },
        }


def main() -> int:
    try:
        value = sys.stdin.buffer.read(65537)
        if len(value) > 65536:
            raise UploadProblem(
                "invalid_request", "The internal upload input exceeded its size limit."
            )
        spec = json.loads(value)
        if not isinstance(spec, dict):
            raise UploadProblem("invalid_request", "The internal upload input is invalid.")
        report({"kind": "result", "receipt": run(spec)})
        return 0
    except UploadProblem as error:
        report({"kind": "error", "code": error.code, "message": str(error)})
    except (KeyError, TypeError, ValueError, OSError, http.client.HTTPException):
        report(
            {
                "kind": "error",
                "code": "python_upload_failed",
                "message": "The Private transfer stopped. Inspect the saved upload job.",
            }
        )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
