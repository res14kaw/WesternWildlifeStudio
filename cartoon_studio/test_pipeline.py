"""Focused checks for timing, scope, and recoverable episode checkpoints."""

import json
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

from .animator import mouth_cue
from .renderer import ShotQueue, episode_lock
from .script_engine import build_episode, validate_episode

CONFIG = json.loads(Path(__file__).with_name("config.yaml").read_text(encoding="utf-8"))


class CartoonPipelineTests(unittest.TestCase):
    def test_pilot_writes_repeatable_continuity_and_keeps_locked_voice_ids(self):
        with TemporaryDirectory() as directory:
            memory = Path(directory) / "series.sqlite"
            first = build_episode(CONFIG, "pilot", memory)
            self.assertEqual(first, build_episode(CONFIG, "pilot", memory))
            altered = deepcopy(first)
            altered["acts"][0]["scenes"][0]["shots"][0]["dialogue_lines"][0]["voice_id"] = "changed"
            with self.assertRaisesRegex(ValueError, "locked voice"):
                validate_episode(altered, CONFIG, "pilot")

    def test_full_episode_accepts_exact_frames_and_rejects_one_frame_off(self):
        words = "We follow copper sparks from the garden gate and find fresh clues along the quiet old stone bridge."
        episode = {"episode_id": "episode-test", "title": "Timing fixture", "fps": 24, "acts": []}
        n = 0
        for a in range(3):
            act = {"act_id": "act-" + str(a), "scenes": []}
            for s in range(10):
                scene = {"scene_id": f"scene-{a}-{s}", "shots": []}
                for _ in range(7):
                    scene["shots"].append(
                        {
                            "shot_id": f"shot-{n}",
                            "location_id": "bridge",
                            "characters_present": ["mara"],
                            "camera_shot": "Medium",
                            "action_prompt": "Mara studies the bridge signal.",
                            "character_expression": {"mara": "curious"},
                            "dialogue_lines": [
                                {"character_id": "mara", "voice_id": "af_heart", "text": words}
                            ],
                            "sfx_cues": [],
                            "music_mood": "mystery",
                            "duration_frames": (8 if n < 30 else 7) * 24,
                        }
                    )
                    n += 1
                act["scenes"].append(scene)
            episode["acts"].append(act)
        self.assertEqual(n, 210)
        self.assertIs(validate_episode(episode, CONFIG, "full-episode"), episode)
        episode["acts"][2]["scenes"][9]["shots"][6]["duration_frames"] += 1
        with self.assertRaisesRegex(ValueError, "1500 seconds"):
            validate_episode(episode, CONFIG, "full-episode")

    def test_checkpoint_hash_prevents_resuming_changed_bytes(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            movie = root / "shot.mp4"
            movie.write_bytes(b"verified movie bytes")
            queue = ShotQueue(root / "episode_state.db")
            try:
                queue.update("input", "one", "verified", movie, {"backend": "test"})
                self.assertEqual(queue.reuse("input", movie), {"backend": "test"})
                movie.write_bytes(b"different movie data")
                self.assertIsNone(queue.reuse("input", movie))
            finally:
                queue.close()

    def test_exclusive_episode_lock_and_mouth_cues(self):
        with TemporaryDirectory() as directory:
            with episode_lock(Path(directory)):
                with self.assertRaisesRegex(RuntimeError, "already running"):
                    with episode_lock(Path(directory)):
                        self.fail("Concurrent writer entered the locked episode")
        lines = [
            {
                "character_id": "zip",
                "start": 0.1,
                "end": 0.8,
                "cues": [{"start": 0.11, "end": 0.6, "value": "D"}],
            }
        ]
        self.assertEqual(mouth_cue(lines, "zip", 0.32), ("D", True))
        self.assertEqual(mouth_cue(lines, "mara", 0.32), ("X", False))
        self.assertEqual(mouth_cue(lines, "zip", 0.80), ("X", False))


if __name__ == "__main__":
    unittest.main()
