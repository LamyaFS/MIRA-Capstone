"""Set scoring: frame buffer, gates, chunking, long sets, endpoint, config and
model loading. The scoring models are replaced by fakes here; the optional
real-model test runs only when MIRA_SCORING_MODEL_DIR is set."""

import http.client
import json
import os
import threading
import unittest
from pathlib import Path

import numpy as np

from pose_service.config import Config, ConfigError, load_config
from pose_service.model import ModelError
from pose_service.reps import RepCounters
from pose_service.scoring import (DEFAULT_SHA256, FrameBuffer, ScoringSettings, SetScorer, chunk_bounds,
                                  load_scoring_models)
from pose_service.server import FeedServer, LatestMessage
from pose_service.sources import PoseFrame
from tests.helpers import temp_dir
from tests.rep_motion import frames, reps_profile

SETTINGS = ScoringSettings(enabled=True, model_dir="/opt/mira/models/scoring")
E5_INDEX = 4


class FakeModels:
    """Records every call; returns (po, cf) = (call number, 2 x call number)."""

    def __init__(self):
        self.calls: list[np.ndarray] = []

    def __call__(self, seq):
        self.calls.append(seq)
        n = len(self.calls)
        return float(n), float(2 * n)

    def predictors(self):
        return {code: self for code in ("E1", "E2", "E3", "E4", "E5")}


def run_squats(n_reps, rep_seconds=2.5, pause_seconds=1.0, persons=None, missing=None, fps=30.0):
    """Feed n squats into a buffer and the repetition counters; returns (buffer, counters, t_from, t_to)."""
    buffer, counters = FrameBuffer(), RepCounters(epoch="test")
    amplitude, seconds = reps_profile(n_reps, rep_seconds=rep_seconds, pause_seconds=pause_seconds)
    for frame in frames("E5", amplitude, seconds, fps=fps, persons=persons, missing=missing):
        buffer.add(frame)
        counters.observe(frame)
    return buffer, counters, 0.5, seconds - 0.5


def scorer(buffer, counters=None, activity=None, models=None, settings=SETTINGS):
    models = models or FakeModels()
    return SetScorer(buffer, settings, models.predictors(), activity,
                     counters.completed_between if counters else None), models


class Chunks(unittest.TestCase):
    def test_chunk_bounds_split_at_repetition_ends(self):
        reps = [float(t) for t in range(1, 11)]  # 10 repetitions ending at 1..10 s
        self.assertEqual(chunk_bounds(0.0, 12.0, reps, 5), [(0.0, 5.0), (5.0, 12.0)])
        reps15 = [float(t) for t in range(1, 16)]
        self.assertEqual(chunk_bounds(0.0, 16.0, reps15, 5), [(0.0, 5.0), (5.0, 10.0), (10.0, 16.0)])
        self.assertEqual(len(chunk_bounds(0.0, 8.0, [float(t) for t in range(1, 8)], 5)), 2, "7 reps: at least 2 chunks")

    def test_five_reps_scored_whole(self):
        buffer, counters, a, b = run_squats(5)
        result, models = scorer(buffer, counters)[0].score("E5", a, b), None
        self.assertTrue(result["scored"])
        self.assertEqual((result["chunks"], result["reps"], result["longSet"]), (1, 5, False))
        self.assertEqual((result["po"], result["cf"], result["ts"]), (1.0, 2.0, 3.0))
        self.assertEqual(result["modelSha256"], DEFAULT_SHA256["E5"])

    def test_six_reps_still_whole(self):
        buffer, counters, a, b = run_squats(6)
        self.assertEqual(scorer(buffer, counters)[0].score("E5", a, b)["chunks"], 1)

    def test_ten_reps_two_chunks_and_the_mean(self):
        buffer, counters, a, b = run_squats(10)
        s, models = scorer(buffer, counters)
        result = s.score("E5", a, b)
        self.assertEqual((result["chunks"], result["reps"], result["longSet"]), (2, 10, False))
        self.assertEqual(len(models.calls), 2)
        self.assertEqual((result["po"], result["cf"], result["ts"]), (1.5, 3.0, 4.5), "mean of (1, 2) and (2, 4)")

    def test_fifteen_reps_three_chunks(self):
        buffer, counters, a, b = run_squats(15)
        self.assertEqual(scorer(buffer, counters)[0].score("E5", a, b)["chunks"], 3)

    def test_no_repetition_times_long_set_flag(self):
        buffer, _, a, b = run_squats(10)  # about 37 s, scored without the counters
        result = scorer(buffer, None)[0].score("E5", a, b)
        self.assertEqual((result["scored"], result["chunks"], result["reps"], result["longSet"]), (True, 1, None, True))
        short, _, a2, b2 = run_squats(5)  # about 20 s: not a long set
        self.assertFalse(scorer(short, None)[0].score("E5", a2, b2)["longSet"])

    def test_model_input_is_300_frames_in_the_kimore_frame(self):
        buffer, counters, a, b = run_squats(5)
        s, models = scorer(buffer, counters)
        s.score("E5", a, b)
        seq = models.calls[0]
        self.assertEqual(seq.shape, (300, 12, 3))
        self.assertTrue(np.isfinite(seq).all())
        self.assertTrue((seq[:, 6, 1] > seq[:, 10, 1]).all(), "Y up: hips above ankles")
        self.assertTrue((seq[:, 1, 0] > seq[:, 0, 0]).all(), "the person's right at +X (KIMORE)")


class NotScored(unittest.TestCase):
    def test_too_short_and_too_long(self):
        buffer, counters, _, _ = run_squats(5)
        s = scorer(buffer, counters)[0]
        self.assertEqual(s.score("E5", 1.0, 3.5)["reason"], "too_short")
        self.assertEqual(s.score("E5", 1.0, 200.0)["reason"], "too_long")

    def test_outside_the_buffer_is_unavailable(self):
        buffer, counters, _, b = run_squats(5)
        self.assertEqual(scorer(buffer, counters)[0].score("E5", -60.0, b)["reason"], "unavailable")

    def test_two_people(self):
        buffer, counters, a, b = run_squats(5, persons=lambda t: 2 if int(t) % 4 == 0 else 1)
        self.assertEqual(scorer(buffer, counters)[0].score("E5", a, b)["reason"], "two_people")

    def test_not_visible(self):
        buffer, counters, a, b = run_squats(5, missing=lambda t: (13, 14) if int(t) % 2 == 0 else ())
        self.assertEqual(scorer(buffer, counters)[0].score("E5", a, b)["reason"], "not_visible")

    def test_different_exercise_needs_confidence(self):
        buffer, counters, a, b = run_squats(5)
        arm_lift = lambda seq: np.array([0.95, 0.01, 0.01, 0.01, 0.02])  # noqa: E731
        self.assertEqual(scorer(buffer, counters, activity=arm_lift)[0].score("E5", a, b)["reason"], "different_exercise")
        unsure = lambda seq: np.array([0.85, 0.0, 0.0, 0.0, 0.15])  # noqa: E731
        self.assertTrue(scorer(buffer, counters, activity=unsure)[0].score("E5", a, b)["scored"])
        squat = lambda seq: np.eye(5)[E5_INDEX]  # noqa: E731
        self.assertTrue(scorer(buffer, counters, activity=squat)[0].score("E5", a, b)["scored"])

    def test_scoring_off(self):
        buffer, counters, a, b = run_squats(5)
        off = SetScorer(buffer, SETTINGS, None, None, None)
        self.assertEqual(off.score("E5", a, b), {"v": 1, "exercise": "E5", "scored": False, "reason": "unavailable"})


class Buffer(unittest.TestCase):
    def test_keeps_only_the_last_seconds_and_resets_on_a_clock_jump(self):
        buffer = FrameBuffer(seconds=10)
        for i in range(600):
            buffer.add(PoseFrame(t=i / 30, persons=1))
        got, covered = buffer.between(0.0, 30.0)
        self.assertLessEqual(got[-1].t - got[0].t, 10.0)
        self.assertFalse(covered)
        self.assertAlmostEqual(buffer.latest_time(), 599 / 30)
        buffer.add(PoseFrame(t=1.0, persons=1))
        self.assertEqual(len(buffer.between(0.0, 5.0)[0]), 1)


class Endpoint(unittest.TestCase):
    def setUp(self):
        buffer, counters, self.a, self.b = run_squats(5)
        self.scorer, _ = scorer(buffer, counters)
        self.server = FeedServer(Config(model_path="x"), LatestMessage(), lambda: {"ok": True}, port=0, scorer=self.scorer)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def get(self, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request("GET", path, headers={"Host": f"127.0.0.1:{self.port}", "X-MIRA-Agent": "1", **(headers or {})})
        response = conn.getresponse()
        body = response.read()
        conn.close()
        return response.status, (json.loads(body) if body else None)

    def test_score_a_set(self):
        status, body = self.get(f"/v1/score/E5/{self.a:.3f}/{self.b:.3f}")
        self.assertEqual(status, 200)
        self.assertTrue(body["scored"])
        self.assertEqual(set(body), {"v", "exercise", "scored", "po", "cf", "ts", "chunks", "reps", "longSet", "modelSha256"})

    def test_bad_requests(self):
        for path in ("/v1/score/E6/1/5", "/v1/score/E5/abc/5", "/v1/score/E5/5/1", "/v1/score/E5/1",
                     "/v1/score/E5/1/5?x=1", "/v1/score/E5/-1/5"):
            with self.subTest(path=path):
                self.assertEqual(self.get(path)[0], 400)
        self.assertEqual(self.get(f"/v1/score/E5/{self.a}/{self.b}", {"X-MIRA-Agent": "0"})[0], 403)
        self.assertEqual(self.get(f"/v1/score/E5/{self.a}/{self.b}", {"Origin": "http://evil.example"})[0], 403)

    def test_one_set_at_a_time(self):
        self.scorer.lock.acquire()
        try:
            self.assertEqual(self.get(f"/v1/score/E5/{self.a:.3f}/{self.b:.3f}")[0], 429)
        finally:
            self.scorer.lock.release()


class Settings(unittest.TestCase):
    def test_scoring_section(self):
        example = (Path(__file__).resolve().parent.parent / "config.example.ini").read_text(encoding="utf-8")
        with temp_dir() as tmp:
            cfg = Path(tmp) / "c.ini"
            cfg.write_text(example, encoding="utf-8")
            self.assertFalse(load_config(str(cfg)).scoring.enabled, "off unless enabled = true")
            # The example has a [scoring] section (off): switch it on and point it at the Jetson path.
            on = example.replace("enabled = false", "enabled = true").replace(
                "model_dir = C:\\Projects\\MIRA-models\\scoring", "model_dir = /opt/mira/models/scoring")
            cfg.write_text(on, encoding="utf-8")
            loaded = load_config(str(cfg)).scoring
            self.assertTrue(loaded.enabled)
            self.assertEqual(loaded.model_dir, "/opt/mira/models/scoring")
            self.assertEqual(dict(loaded.sha256), DEFAULT_SHA256, "the example pins the same hashes")
            for old, new in (("model_dir = /opt/mira/models/scoring", "model_dir = models"),
                             (DEFAULT_SHA256["E5"], "abc"),
                             ("enabled = true", "enabled = true\nmodel_path = x")):
                cfg.write_text(on.replace(old, new), encoding="utf-8")
                with self.subTest(change=new), self.assertRaises(ConfigError):
                    load_config(str(cfg))

    def test_loader_refuses_missing_or_different_files(self):
        with temp_dir() as tmp:
            with self.assertRaisesRegex(ModelError, "not found"):
                load_scoring_models(ScoringSettings(enabled=True, model_dir=tmp))
            for n in range(1, 6):
                (Path(tmp) / f"jetson_5fold_Es{n}.pt").write_bytes(b"not the pinned model")
            with self.assertRaisesRegex(ModelError, "SHA-256 does not match"):
                load_scoring_models(ScoringSettings(enabled=True, model_dir=tmp))
        Config(model_path="x").validate()


MODEL_DIR = os.environ.get("MIRA_SCORING_MODEL_DIR")


@unittest.skipUnless(MODEL_DIR, "set MIRA_SCORING_MODEL_DIR to run the real scoring models")
class RealModels(unittest.TestCase):
    def test_real_models_score_a_synthetic_squat_set(self):
        predictors = load_scoring_models(ScoringSettings(enabled=True, model_dir=MODEL_DIR))
        buffer, counters, a, b = run_squats(5)
        s = SetScorer(buffer, SETTINGS, predictors, None, counters.completed_between)
        first, second = s.score("E5", a, b), s.score("E5", a, b)
        self.assertTrue(first["scored"])
        self.assertEqual(first, second, "the same set scores the same")
        self.assertTrue(0 <= first["po"] <= 15 and 0 <= first["cf"] <= 35)
        self.assertAlmostEqual(first["ts"], first["po"] + first["cf"], places=6)
        ten, counters10, a10, b10 = run_squats(10)
        chunked = SetScorer(ten, SETTINGS, predictors, None, counters10.completed_between).score("E5", a10, b10)
        self.assertEqual(chunked["chunks"], 2)


if __name__ == "__main__":
    unittest.main()
