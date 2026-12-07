"""Optional local ComfyUI adapter for reference-conditioned cartoon shots."""

from __future__ import annotations

import hashlib
import http.client
import json
import logging
import math
import os
import re
import tempfile
import time
import uuid
from pathlib import Path
from urllib.parse import urlencode

LOG = logging.getLogger(__name__)
MAX_JSON = 1024 * 1024
MAX_INPUT = 16 * 1024 * 1024
MAX_VIDEO = 128 * 1024 * 1024
MEDIA_FOLDER = "cartoon-studio"
NODE_ID = re.compile(r"[1-9][0-9]{0,7}\Z")
PROMPT_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z", re.I)
MOTION_NODES = frozenset({"WanImageToVideo", "WanSoundImageToVideo"})
LOCAL_NODES = MOTION_NODES | {
    "LoadImage",
    "LoadAudio",
    "AudioEncoderLoader",
    "AudioEncoderEncode",
    "UNETLoader",
    "CLIPLoader",
    "DualCLIPLoader",
    "VAELoader",
    "CLIPVisionLoader",
    "CLIPVisionEncode",
    "CLIPTextEncode",
    "ModelSamplingSD3",
    "ModelSamplingDiscrete",
    "LoraLoaderModelOnly",
    "KSampler",
    "KSamplerAdvanced",
    "VAEDecode",
    "VAEDecodeTiled",
    "ImageScale",
    "ImageScaleBy",
    "RandomNoise",
    "DisableNoise",
    "CFGGuider",
    "BasicGuider",
    "BasicScheduler",
    "KSamplerSelect",
    "SamplerCustomAdvanced",
    "CreateVideo",
    "SaveVideo",
}


class MotionUnavailable(RuntimeError):
    """An optional local shot could not be delegated safely."""


def _bounded_read(path: Path, limit: int) -> bytes:
    with path.open("rb") as source:
        data = source.read(limit + 1)
    if not data or len(data) > limit:
        raise MotionUnavailable("The configured workflow or media exceeds its size limit.")
    return data


class _LocalComfy:
    def __init__(self, port: int, timeout: float) -> None:
        self.port = port
        self.deadline = time.monotonic() + timeout

    def _remaining(self) -> float:
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise MotionUnavailable("The local ComfyUI shot timed out.")
        return remaining

    def request(
        self,
        route: str,
        body: bytes | None = None,
        content_type: str = "application/json",
        *,
        limit: int = MAX_JSON,
    ) -> bytes:
        connection = http.client.HTTPConnection(
            "127.0.0.1", self.port, timeout=min(15, self._remaining())
        )
        try:
            connection.request(
                "POST" if body is not None else "GET",
                route,
                body,
                {"Content-Type": content_type, "Accept-Encoding": "identity"},
            )
            response = connection.getresponse()
            if response.status != 200:
                raise MotionUnavailable(f"ComfyUI returned HTTP {response.status}.")
            size = response.getheader("Content-Length")
            if size is not None and (not size.isdecimal() or int(size) > limit):
                raise MotionUnavailable("A local ComfyUI response exceeds its size limit.")
            output = bytearray()
            while True:
                self._remaining()
                chunk = response.read1(min(256 * 1024, limit + 1 - len(output)))
                if not chunk:
                    return bytes(output)
                output.extend(chunk)
                if len(output) > limit:
                    raise MotionUnavailable("A local ComfyUI response exceeds its size limit.")
        finally:
            connection.close()

    def submit(self, graph: dict) -> str:
        data = json.loads(self.request("/prompt", json.dumps({"prompt": graph}).encode("utf-8")))
        prompt_id = data.get("prompt_id") if isinstance(data, dict) else None
        if not isinstance(prompt_id, str) or not PROMPT_ID.fullmatch(prompt_id):
            raise MotionUnavailable("ComfyUI did not acknowledge the shot.")
        return prompt_id

    def upload(self, source: Path, prefix: str, audio: bool = False, reference: int = 0) -> str:
        data = _bounded_read(source, MAX_INPUT)
        suffix = "-dialogue.wav" if audio else f"-reference-{reference}.png"
        filename = prefix + suffix
        if audio:
            if not data.startswith(b"RIFF") or data[8:12] != b"WAVE":
                raise MotionUnavailable("External dialogue conditioning needs a PCM WAV stem.")
        elif not data.startswith(b"\x89PNG\r\n\x1a\n"):
            raise MotionUnavailable("The local image-to-video graph needs a PNG keyframe.")
        boundary = "CartoonStudio" + uuid.uuid4().hex
        common = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ninput\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="subfolder"\r\n\r\n{MEDIA_FOLDER}\r\n'
            f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{filename}"\r\n'
            f"Content-Type: {'audio/wav' if audio else 'image/png'}\r\n\r\n"
        ).encode("ascii")
        body = common + data + f"\r\n--{boundary}--\r\n".encode("ascii")
        result = json.loads(
            self.request("/upload/image", body, f"multipart/form-data; boundary={boundary}")
        )
        if (
            not isinstance(result, dict)
            or result.get("name") != filename
            or (result.get("type"), result.get("subfolder")) != ("input", MEDIA_FOLDER)
        ):
            raise MotionUnavailable("ComfyUI did not confirm the isolated input filename.")
        return MEDIA_FOLDER + "/" + filename

    def video(self, prompt_id: str, output_node: str, prefix: str) -> bytes:
        while True:
            history = json.loads(self.request("/history/" + prompt_id))
            entry = history.get(prompt_id) if isinstance(history, dict) else None
            if isinstance(entry, dict):
                status = entry.get("status") or {}
                if status.get("status_str") == "error":
                    raise MotionUnavailable(
                        "The local ComfyUI workflow failed. Check its queue for details."
                    )
                outputs = entry.get("outputs") or {}
                media = outputs.get(output_node) or {}
                for category in ("videos", "gifs", "images"):
                    for item in media.get(category) or []:
                        if not isinstance(item, dict):
                            continue
                        filename = item.get("filename")
                        if (
                            not isinstance(filename, str)
                            or not re.fullmatch(
                                re.escape(prefix) + r"_[0-9]{1,12}_?\.mp4", filename
                            )
                            or (item.get("type"), item.get("subfolder")) != ("output", MEDIA_FOLDER)
                        ):
                            continue
                        query = urlencode(
                            {"filename": filename, "subfolder": MEDIA_FOLDER, "type": "output"}
                        )
                        data = self.request("/view?" + query, limit=MAX_VIDEO)
                        if len(data) < 32 or data[4:8] != b"ftyp":
                            raise MotionUnavailable(
                                "ComfyUI returned a file without an MP4 header."
                            )
                        return data
                if status.get("completed"):
                    raise MotionUnavailable(
                        "The local graph did not produce its expected private MP4."
                    )
            time.sleep(min(2, self._remaining()))


def _node(
    graph: dict, options: dict, setting: str, allowed: set[str] | frozenset[str]
) -> tuple[str, dict]:
    value = options.get(setting)
    node_id = str(value) if value is not None else ""
    node = graph.get(node_id)
    if not node or node["class_type"] not in allowed:
        raise MotionUnavailable(f"Configure {setting} using the expected local node type.")
    return node_id, node["inputs"]


def _linked(graph: dict, start: str) -> set[str]:
    stack = [start]
    seen = set()
    while stack:
        name = stack.pop()
        if name in seen:
            continue
        seen.add(name)
        stack.extend(
            value[0] for value in graph[name]["inputs"].values() if isinstance(value, list)
        )
    return seen


def _workflow(options: dict) -> dict:
    configured = options.get("workflow")
    if not isinstance(configured, (str, Path)) or not str(configured).strip():
        raise MotionUnavailable("Choose a local API-format ComfyUI workflow JSON file.")
    graph = json.loads(_bounded_read(Path(configured), MAX_JSON).decode("utf-8-sig"))
    if not isinstance(graph, dict) or not 1 <= len(graph) <= 100:
        raise MotionUnavailable("The local workflow must contain between one and 100 nodes.")
    for node_id, node in graph.items():
        if (
            not NODE_ID.fullmatch(node_id)
            or not isinstance(node, dict)
            or (
                not isinstance(node.get("class_type"), str) or node["class_type"] not in LOCAL_NODES
            )
            or not isinstance(node.get("inputs"), dict)
        ):
            raise MotionUnavailable("The workflow contains an unsupported node or format.")
        for value in node["inputs"].values():
            if isinstance(value, list):
                if not (
                    len(value) == 2
                    and isinstance(value[0], str)
                    and value[0] in graph
                    and type(value[1]) is int
                    and 0 <= value[1] < 20
                ):
                    raise MotionUnavailable("The workflow contains an invalid node connection.")
            elif (
                type(value) not in (bool, int, float, str)
                or (type(value) is float and not math.isfinite(value))
                or (isinstance(value, str) and len(value) > 8_000)
            ):
                raise MotionUnavailable("The workflow contains an invalid literal input.")
    return graph


def render_external_shot(
    config: dict, output: Path, keyframe: Path, shot: dict, dialogue_wav: Path | None = None
) -> dict | None:
    """Delegate one shot when a local Wan graph is available. Otherwise use the rig."""
    options = config.get("motion", config)
    if not isinstance(options, dict) or options.get("backend") != "comfyui":
        return None
    try:
        if output.suffix.lower() != ".mp4":
            raise MotionUnavailable("External shot output must be an MP4 path.")
        port = options.get("port", 8188)
        timeout = options.get("timeout_seconds", 600)
        fps = options.get("fps", 16)
        if (
            type(port) is not int
            or not 1024 <= port <= 65535
            or (type(timeout) not in (int, float) or not 10 <= timeout <= 1800)
            or type(fps) is not int
            or not 8 <= fps <= 30
        ):
            raise MotionUnavailable("Invalid local ComfyUI port, timeout, or frame rate.")

        graph = _workflow(options)
        image_id, image = _node(graph, options, "image_node", {"LoadImage"})
        prompt_id, prompt = _node(graph, options, "prompt_node", {"CLIPTextEncode"})
        motion_id, motion = _node(graph, options, "motion_node", MOTION_NODES)
        output_id, save = _node(graph, options, "output_node", {"SaveVideo"})
        dependencies = _linked(graph, motion_id)
        motion_type = graph[motion_id]["class_type"]
        keyframe_link = motion.get(
            "start_image" if motion_type == "WanImageToVideo" else "ref_image"
        )
        positive_link = motion.get("positive")
        if (
            not isinstance(keyframe_link, list)
            or image_id not in _linked(graph, keyframe_link[0])
            or not isinstance(positive_link, list)
            or prompt_id not in _linked(graph, positive_link[0])
            or motion_id not in _linked(graph, output_id)
        ):
            raise MotionUnavailable(
                "Connect the selected reference and positive prompt to the saved video."
            )
        if sum(node["class_type"] == "SaveVideo" for node in graph.values()) != 1:
            raise MotionUnavailable("Use a single SaveVideo output in the local graph.")

        references = []
        configured_references = options.get("reference_nodes", {})
        source_references = shot.get("reference_images", {})
        if not isinstance(configured_references, dict) or len(configured_references) > 6:
            raise MotionUnavailable("Configure up to six local cast reference loaders.")
        used_inputs = {image_id}
        for character, setting in configured_references.items():
            ref_id, reference = _node(graph, {"reference": setting}, "reference", {"LoadImage"})
            source = (
                source_references.get(character) if isinstance(source_references, dict) else None
            )
            if (
                ref_id not in dependencies
                or ref_id in used_inputs
                or not isinstance(source, (str, Path))
            ):
                raise MotionUnavailable(
                    "Each cast reference must be a pinned image connected to its own loader."
                )
            used_inputs.add(ref_id)
            references.append((reference, Path(source)))

        audio_conditioned = dialogue_wav is not None
        audio = None
        if audio_conditioned:
            if motion_type != "WanSoundImageToVideo":
                raise MotionUnavailable(
                    "This speaking shot needs audio-conditioned motion. Using the talking rig."
                )
            audio_id, audio = _node(graph, options, "audio_node", {"LoadAudio"})
            encoder_link = motion.get("audio_encoder_output")
            if not isinstance(encoder_link, list) or audio_id not in _linked(
                graph, encoder_link[0]
            ):
                raise MotionUnavailable(
                    "Connect the WAV through an audio encoder to the speaking motion node."
                )
        else:
            # A configured audio graph must never consume a different shot's input file.
            motion.pop("audio_encoder_output", None)

        duration = shot.get("duration_seconds", shot.get("duration"))
        if duration is not None:
            if type(duration) not in (int, float) or not 1 <= duration <= 15:
                raise MotionUnavailable("Local motion shots must be between one and 15 seconds.")
            motion["length"] = 4 * math.ceil((duration * fps - 1) / 4) + 1
        if type(motion.get("length")) is not int or not 1 <= motion["length"] <= 453:
            raise MotionUnavailable("The local motion graph's frame count exceeds the shot budget.")
        motion["batch_size"] = 1
        for node in graph.values():
            if node["class_type"] == "CreateVideo":
                node["inputs"]["fps"] = fps
                # The episode compiler always supplies the original mixed stems.
                node["inputs"].pop("audio", None)

        action = shot.get("action_prompt")
        if not isinstance(action, str) or not action.strip() or len(action) > 2_000:
            raise MotionUnavailable("The shot needs a short motion direction.")
        prompt["text"] = (
            " ".join(
                str(shot.get(key) or "")[:120] for key in ("camera_shot", "character_expression")
            ).strip()
            + ". "
            + action
        )
        seed = shot.get("seed")
        if seed is None:
            seed = int.from_bytes(
                hashlib.sha256(_bounded_read(keyframe, MAX_INPUT) + action.encode()).digest()[:4],
                "big",
            )
        if type(seed) is not int or not 0 <= seed < 2**53:
            raise MotionUnavailable("The shot seed must be a nonnegative safe integer.")
        for node in graph.values():
            seed_input = {
                "KSampler": "seed",
                "KSamplerAdvanced": "noise_seed",
                "RandomNoise": "noise_seed",
            }.get(node["class_type"])
            if seed_input:
                node["inputs"][seed_input] = seed

        prefix = "shot-" + uuid.uuid4().hex
        client = _LocalComfy(port, timeout)
        image["image"] = client.upload(keyframe, prefix)
        for index, (reference, source) in enumerate(references, start=1):
            reference["image"] = client.upload(source, prefix, reference=index)
        if audio is not None and dialogue_wav is not None:
            audio["audio"] = client.upload(dialogue_wav, prefix, audio=True)
        save.update(filename_prefix=MEDIA_FOLDER + "/" + prefix, format="mp4")
        # Modern API exports flatten SaveVideo's nested format widget to dotted keys.
        codec = "format.codec" if "format.codec" in save else "codec"
        save[codec] = "h264"
        job = client.submit(graph)
        data = client.video(job, output_id, prefix)
        output.parent.mkdir(parents=True, exist_ok=True)
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile(
                dir=output.parent, prefix="motion-", suffix=".mp4", delete=False
            ) as temp:
                temp_path = Path(temp.name)
                temp.write(data)
            os.replace(temp_path, output)
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)
        return {
            "backend": "comfyui",
            "prompt_id": job,
            "audio_conditioned": audio_conditioned,
            "seed": seed,
            "reference_count": 1 + len(references),
            "sha256": hashlib.sha256(data).hexdigest(),
        }
    except MotionUnavailable as exc:
        LOG.warning("Local ComfyUI shot unavailable. %s", exc)
    except (OSError, http.client.HTTPException, ValueError, TypeError, AttributeError):
        LOG.warning("Local ComfyUI shot unavailable. Check the workflow and local server.")
    return None
