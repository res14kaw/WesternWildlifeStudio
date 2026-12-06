import asyncio
from types import SimpleNamespace

import numpy as np

from scripts import align_narration, edge_narration, kokoro_narration


def test_edge_word_offsets_capture_service_prosody_and_audio(monkeypatch, tmp_path):
    calls = []

    class FakeCommunicator:
        def __init__(self, text, voice, **options):
            calls.append((text, voice, options))

        async def stream(self):
            yield {"type": "audio", "data": b"example audio"}
            yield {
                "type": "WordBoundary",
                "text": "Hello",
                "offset": 1_250_000,
                "duration": 2_750_000,
            }

    monkeypatch.setattr(edge_narration.edge_tts, "Communicate", FakeCommunicator)
    result = asyncio.run(
        edge_narration.synthesize(tmp_path, "en-US-BrianNeural", ["Hello"], rate=6, pitch=5)
    )
    assert result == [[{"text": "Hello", "startMs": 125, "endMs": 400}]]
    assert (tmp_path / "edge-0.mp3").read_bytes() == b"example audio"
    assert calls[0][2]["boundary"] == "WordBoundary"
    assert calls[0][2]["rate"] == "+6%"
    assert calls[0][2]["pitch"] == "+5Hz"


def test_edge_can_share_a_chapter_recording_and_rebase_its_word_boundaries(monkeypatch, tmp_path):
    calls = []

    class ChapterCommunicator:
        def __init__(self, text, voice, **options):
            self.text = text
            calls.append(text)

        async def stream(self):
            yield {"type": "audio", "data": b"voice bytes"}
            for index, word in enumerate(self.text.replace(".", "").split()):
                yield {
                    "type": "WordBoundary",
                    "text": word,
                    "offset": (index * 600 + 80) * 10_000,
                    "duration": 250 * 10_000,
                }

    monkeypatch.setattr(edge_narration.edge_tts, "Communicate", ChapterCommunicator)
    result = asyncio.run(
        edge_narration.synthesize(
            tmp_path,
            "en-US-AndrewMultilingualNeural",
            ["Clouds rise.", "Clouds change.", "Rain falls."],
            chapters=["intro", "intro", "rain"],
        )
    )
    assert calls == ["Clouds rise. Clouds change.", "Rain falls."]
    assert [row["file"] for row in result] == [
        "edge-chapter-0.mp3",
        "edge-chapter-0.mp3",
        "edge-chapter-2.mp3",
    ]
    assert all(row["words"][0]["startMs"] == 35 for row in result)
    assert result[0]["endMs"] < result[1]["startMs"]


def test_cached_kokoro_preserves_model_tokens_and_segment_offsets(monkeypatch, tmp_path):
    import sys
    import wave

    class Audio:
        def detach(self):
            return self

        def cpu(self):
            return self

        def numpy(self):
            return np.zeros(24_000, dtype=np.float32)

    class Pipeline:
        def __init__(self, lang_code, device):
            assert (lang_code, device) == ("a", "cpu")

        def __call__(self, text, voice, speed):
            assert (text, voice, speed) == ("one two", "af_heart", 1.04)
            for word in text.split():
                yield SimpleNamespace(
                    audio=Audio(), tokens=[SimpleNamespace(text=word, start_ts=0.05, end_ts=0.3)]
                )

    monkeypatch.setitem(sys.modules, "kokoro", SimpleNamespace(KPipeline=Pipeline))
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_DISABLE_TELEMETRY", "1")
    result = kokoro_narration.synthesize(tmp_path, "af_heart", ["one two"], 4)
    assert result == [
        [
            {"text": "one", "startMs": 50, "endMs": 300},
            {"text": "two", "startMs": 1050, "endMs": 1300},
        ]
    ]
    with wave.open(str(tmp_path / "kokoro-0.wav")) as audio:
        assert audio.getframerate() == 24_000
        assert audio.getnframes() == 48_000


def test_whisper_only_returns_confident_words_from_a_local_model(monkeypatch, tmp_path):
    import sys

    model_path = tmp_path / "whisper"
    model_path.mkdir()
    for filename in ("model.bin", "config.json", "tokenizer.json"):
        (model_path / filename).touch()
    pcm = tmp_path / "track.raw"
    np.zeros(48_000, dtype="<i2").tofile(pcm)

    class Model:
        def __init__(self, path, **options):
            assert path == str(model_path)
            assert options["device"] == "cpu"
            assert options["local_files_only"] is True

        def transcribe(self, audio, **options):
            assert audio.shape == (16_000,)
            assert options["word_timestamps"] is True
            words = [
                SimpleNamespace(word=" One", start=0.075, end=0.233),
                SimpleNamespace(word=" two.", start=0.34, end=0.5),
            ]
            return [SimpleNamespace(words=words)], None

    monkeypatch.setitem(sys.modules, "faster_whisper", SimpleNamespace(WhisperModel=Model))
    assert align_narration.align(
        model_path,
        tmp_path,
        [
            {"pcm": str(pcm), "text": "One two."},
            {"pcm": str(pcm), "text": "Different narration."},
        ],
    ) == [
        [
            {"text": "One", "startMs": 75, "endMs": 233},
            {"text": "two.", "startMs": 340, "endMs": 500},
        ],
        [],
    ]
