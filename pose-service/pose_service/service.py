"""Pipeline: pose source -> mirror check + rolling window -> model -> latest feed message."""

from __future__ import annotations

import logging
import threading

from .feed import Predictor
from .mirror import MirrorCheck
from .server import LatestMessage
from .sources import PoseSource
from .window import WindowBuffer

log = logging.getLogger("mira.pose")


class Pipeline:
    def __init__(self, source: PoseSource, buffer: WindowBuffer, predictor: Predictor, latest: LatestMessage,
                 mirror: MirrorCheck):
        self.source = source
        self.buffer = buffer
        self.predictor = predictor
        self.latest = latest
        self.mirror = mirror
        self._stop = threading.Event()

    def run(self) -> None:
        """Consume frames until stopped. Frames are kept only in the rolling window."""
        for frame in self.source.frames():
            if self._stop.is_set():
                return
            before = self.mirror.state
            self.mirror.observe(frame)
            if self.mirror.state != before:
                log.warning(self.mirror.describe())
            window = self.buffer.add(frame)
            if window is not None:
                self.latest.set(self.predictor.message(window, self.mirror.state))

    def start(self) -> threading.Thread:
        thread = threading.Thread(target=self.run, name="pose-pipeline", daemon=True)
        thread.start()
        return thread

    def stop(self) -> None:
        self._stop.set()
