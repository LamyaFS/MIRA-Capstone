"""Movement-quality scoring per set with the KIMORE scoring models (AI estimate).

Models: one TorchScript ensemble per exercise (EndToEnd5FoldEnsemble, 5 folds,
CPU). Input raw_xyz (N, 300, 12, 3): the 12 joints (COCO 5-16) in the KIMORE
camera frame, Y up, the person's right at +X. Normalisation, velocities, bones,
angles and range of motion are computed INSIDE the model; we only resample each
set (or chunk) to 300 frames. Output [PO 0-15, CF 0-35, TS = PO + CF].
Accuracy (5-fold, subject-independent, KIMORE): MAE 4.3-5.5 / 50, R2 0.43-0.65.

A set is scored from the in-memory frame buffer (never written to disk) and is
"not scored" with a reason when it is too short or too long, the person is not
visible enough, more than one person is in view, or the activity model, run on
the whole set, says it was a different exercise (>= 0.9).

KIMORE recordings are bouts of about 5 repetitions. When the repetition counter
saw more than 6 repetitions in a set, the set is split at repetition boundaries
into chunks of about 5, each chunk is scored, and the set score is their mean.
Without repetition times a set longer than KIMORE's bouts for that exercise
(90th percentile of the KIMORE Testing durations) is scored whole and flagged
"long set". Only numbers leave this module.
"""

from __future__ import annotations

import logging
import threading
from collections import deque
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from .model import TARGET_FRAMES, ModelError, sha256_file
from .preprocess import PreprocessError, fill_gaps, frames_to_sequence, resample_sequence, to_model_input
from .sources import PoseFrame

log = logging.getLogger("mira.pose.scoring")

EXERCISES = ("E1", "E2", "E3", "E4", "E5")
FILES = {f"E{n}": f"jetson_5fold_Es{n}.pt" for n in range(1, 6)}
# Pinned model files (the service refuses to load anything else).
DEFAULT_SHA256 = {
    "E1": "38aafde86fbc5e9e7cfeed1570939d9cec361d7559f4267215171fab905bc631",
    "E2": "1bb6530d0c7e16ad6ab60f1b396a16cdfe009848c966c4967de8995b19666db8",
    "E3": "52cf80078bdc99b62571486c47dc67804c11be921cf0ec02b0fa5a438226f651",
    "E4": "1c4a7dc9c5b4c21726a5d4c602673770aa7a5e1f613ca6cf2979da20308516c0",
    "E5": "636d388ea6f8d5ca99a42ae0207be2274dcb23139af563a7afb6a7f8ce5b5d7a",
}
REASONS = ("too_short", "too_long", "not_visible", "two_people", "different_exercise", "unavailable")
PO_MAX, CF_MAX = 15.0, 35.0
# KIMORE Testing recording durations, 90th percentile per exercise (seconds).
KIMORE_BOUT_P90_SECONDS = {"E1": 36.0, "E2": 44.0, "E3": 43.0, "E4": 44.0, "E5": 25.0}


@dataclass(frozen=True)
class ScoringSettings:
    enabled: bool = False
    model_dir: str = ""
    sha256: Mapping[str, str] = field(default_factory=lambda: dict(DEFAULT_SHA256))
    min_seconds: float = 3.0
    max_seconds: float = 180.0
    min_frames: int = 60
    min_joint_fraction: float = 0.8
    max_multi_person_fraction: float = 0.05
    other_exercise_confidence: float = 0.9
    chunk_above_reps: int = 6  # more repetitions than this: split into chunks
    chunk_target_reps: int = 5  # about this many repetitions per chunk (KIMORE bouts)
    # Without repetition times, sets longer than this are flagged "long set".
    long_set_seconds: Mapping[str, float] = field(default_factory=lambda: dict(KIMORE_BOUT_P90_SECONDS))
    min_chunk_seconds: float = 3.0
    min_chunk_frames: int = 30


# ---------------------------------------------------------------- frame buffer
class FrameBuffer:
    """The last `seconds` of frames (time, persons, joints), in memory only."""

    def __init__(self, seconds: float = 200.0):
        self.seconds = seconds
        self._frames: deque[PoseFrame] = deque()
        self._lock = threading.Lock()

    def add(self, frame: PoseFrame) -> None:
        with self._lock:
            if self._frames and frame.t < self._frames[-1].t:
                self._frames.clear()  # the clock went backwards (source restarted)
            self._frames.append(frame)
            while self._frames and frame.t - self._frames[0].t > self.seconds:
                self._frames.popleft()

    def between(self, t_from: float, t_to: float) -> tuple[list[PoseFrame], bool]:
        """Frames in [t_from, t_to], and whether the buffer covers t_from."""
        with self._lock:
            frames = list(self._frames)
        covered = bool(frames) and frames[0].t <= t_from + 0.5
        return [f for f in frames if t_from <= f.t <= t_to], covered

    def latest_time(self) -> float | None:
        with self._lock:
            return self._frames[-1].t if self._frames else None


# ---------------------------------------------------------------- models
Predict = Callable[[np.ndarray], tuple[float, float]]  # (300, 12, 3) -> (po, cf)


def load_scoring_models(settings: ScoringSettings) -> dict[str, Predict]:
    """Loads the five pinned ensembles; refuses any file whose SHA-256 differs."""
    import torch  # noqa: PLC0415

    predictors: dict[str, Predict] = {}
    for code in EXERCISES:
        path = Path(settings.model_dir) / FILES[code]
        if not path.is_file():
            raise ModelError(f"scoring model for {code} not found: {path}")
        actual = sha256_file(path)
        if actual != settings.sha256[code].lower():
            raise ModelError(f"scoring model for {code}: SHA-256 does not match the pinned value")
        module = torch.jit.load(str(path), map_location="cpu")
        module.eval()

        def predict(seq: np.ndarray, module=module) -> tuple[float, float]:
            with torch.no_grad():
                out = module(torch.tensor(seq[None], dtype=torch.float32))[0].numpy()
            return float(out[0]), float(out[1])

        predictors[code] = predict
    log.info("scoring models loaded for %s", ", ".join(EXERCISES))
    return predictors


# ---------------------------------------------------------------- set scorer
def chunk_bounds(t_from: float, t_to: float, reps: Sequence[float], target: int) -> list[tuple[float, float]]:
    """Split [t_from, t_to] at repetition boundaries into chunks of about `target`
    repetitions (at least 2 chunks); the last chunk runs to t_to."""
    n = len(reps)
    chunks = max(2, round(n / target))
    edges = [t_from]
    for k in range(1, chunks):
        edges.append(reps[round(k * n / chunks) - 1])  # end of the last repetition of chunk k
    edges.append(t_to)
    return list(zip(edges[:-1], edges[1:]))


class SetScorer:
    def __init__(self, buffer: FrameBuffer, settings: ScoringSettings,
                 predictors: Mapping[str, Predict] | None,
                 activity: Callable[[np.ndarray], np.ndarray] | None,
                 rep_times: Callable[[str, float, float], list[float]] | None,
                 flip_x: bool = False):
        self.buffer = buffer
        self.settings = settings
        self.predictors = predictors
        self.activity = activity  # filled (T, 12, 3) model-frame sequence -> 5 probabilities
        self.rep_times = rep_times
        self.flip_x = flip_x
        self.lock = threading.Lock()  # one scoring at a time

    @staticmethod
    def _not_scored(code: str, reason: str) -> dict:
        return {"v": 1, "exercise": code, "scored": False, "reason": reason}

    def score(self, code: str, t_from: float, t_to: float) -> dict:
        s = self.settings
        if not self.predictors or code not in self.predictors:
            return self._not_scored(code, "unavailable")
        duration = t_to - t_from
        if duration < s.min_seconds:
            return self._not_scored(code, "too_short")
        if duration > s.max_seconds:
            return self._not_scored(code, "too_long")
        frames, covered = self.buffer.between(t_from, t_to)
        if not covered:
            return self._not_scored(code, "unavailable")  # outside the buffer (e.g. service restarted)
        if len(frames) < s.min_frames:
            return self._not_scored(code, "too_short")
        if sum(f.persons > 1 for f in frames) / len(frames) > s.max_multi_person_fraction:
            return self._not_scored(code, "two_people")
        seq = frames_to_sequence([f.joints if f.persons == 1 else {} for f in frames], self.flip_x)
        if np.isfinite(seq).all(axis=2).mean(axis=0).min() < s.min_joint_fraction:
            return self._not_scored(code, "not_visible")
        try:
            seq = fill_gaps(seq)
        except PreprocessError:
            return self._not_scored(code, "not_visible")
        if self.activity is not None:
            probs = self.activity(seq)
            top = int(np.argmax(probs))
            if EXERCISES[top] != code and float(probs[top]) >= s.other_exercise_confidence:
                return self._not_scored(code, "different_exercise")

        times = np.array([f.t for f in frames])
        reps = self.rep_times(code, t_from, t_to) if self.rep_times else []
        long_set = False
        scores: list[tuple[float, float]] = []
        if len(reps) > s.chunk_above_reps:
            for a, b in chunk_bounds(t_from, t_to, reps, s.chunk_target_reps):
                mask = (times >= a) & (times <= b)
                if b - a < s.min_chunk_seconds or mask.sum() < s.min_chunk_frames:
                    continue
                scores.append(self.predictors[code](resample_sequence(seq[mask], TARGET_FRAMES)))
        if not scores:
            long_set = not reps and duration > s.long_set_seconds[code]
            scores.append(self.predictors[code](resample_sequence(seq, TARGET_FRAMES)))

        po = round(min(max(float(np.mean([p for p, _ in scores])), 0.0), PO_MAX), 1)
        cf = round(min(max(float(np.mean([c for _, c in scores])), 0.0), CF_MAX), 1)
        return {
            "v": 1,
            "exercise": code,
            "scored": True,
            "po": po,
            "cf": cf,
            "ts": round(po + cf, 1),
            "chunks": len(scores),
            "reps": len(reps) if reps else None,
            "longSet": long_set,
            "modelSha256": s.sha256[code].lower(),
        }


def activity_probabilities(model) -> Callable[[np.ndarray], np.ndarray]:
    """The activity model on a whole set (normalize, then resample: its training order)."""
    return lambda seq: model.probabilities(to_model_input(seq, order="train"))[0]
