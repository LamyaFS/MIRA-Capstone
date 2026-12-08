"""Which of the 12 model joints the camera can see right now, for the kiosk's
positioning figure. Uses the frames the pose service already produces: a joint
is in PoseFrame.joints only when YOLO trusts the keypoint, it has a valid depth
and it belongs to the tracked person. A joint's state changes only after the new
state has held for `hold_seconds`, so short tracking drops do not flicker.

Only booleans and the person count leave this module: never coordinates."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable

from .model import JOINT_NAMES, YOLO_KEEP
from .sources import PoseFrame

HOLD_SECONDS = 0.5


def joint_key(name: str) -> str:
    side, part = name.split("_", 1)
    return f"{'left' if side == 'L' else 'right'}_{part.lower()}"


JOINT_KEYS = tuple(joint_key(name) for name in JOINT_NAMES)


class _Debounced:
    def __init__(self) -> None:
        self.value: object = None
        self.pending: object = None
        self.since = 0.0

    def update(self, raw: object, t: float, hold: float) -> None:
        if raw == self.value:
            self.pending = None
            return
        if raw != self.pending:
            self.pending = raw
            self.since = t
            return
        if t - self.since >= hold:
            self.value = raw
            self.pending = None


class VisibilityTracker:
    def __init__(self, hold_seconds: float = HOLD_SECONDS, wall_ms: Callable[[], int] | None = None):
        self.hold_seconds = hold_seconds
        self._wall_ms = wall_ms or (lambda: int(time.time() * 1000))
        self._lock = threading.Lock()
        self._joints = [_Debounced() for _ in YOLO_KEEP]
        self._persons = _Debounced()
        self._last_t: float | None = None
        self._updated_ms: int | None = None

    def observe(self, frame: PoseFrame) -> None:
        with self._lock:
            if self._last_t is not None and frame.t < self._last_t:
                self._joints = [_Debounced() for _ in YOLO_KEEP]
                self._persons = _Debounced()
            self._last_t = frame.t
            one = frame.persons == 1
            for state, index in zip(self._joints, YOLO_KEEP):
                state.update(one and index in frame.joints, frame.t, self.hold_seconds)
            self._persons.update(min(int(frame.persons), 9), frame.t, self.hold_seconds)
            self._updated_ms = self._wall_ms()

    def snapshot(self) -> dict | None:
        with self._lock:
            if self._updated_ms is None:
                return None
            return {
                "joints": {key: state.value if isinstance(state.value, bool) else None
                           for key, state in zip(JOINT_KEYS, self._joints)},
                "personsInView": self._persons.value if isinstance(self._persons.value, int) else None,
                "updatedMs": self._updated_ms,
            }
