from __future__ import annotations

import json
import logging
import subprocess
from collections.abc import Callable, Iterable, Iterator

from .events import Utterance

log = logging.getLogger("mira.voice")

CHUNK_BYTES = 4000


def parse_result(raw: str, min_confidence: float) -> Utterance | None:
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    words = [w for w in data.get("result") or [] if isinstance(w, dict) and w.get("word") not in (None, "[unk]")]
    text = " ".join(str(w["word"]) for w in words) if words else str(data.get("text") or "").replace("[unk]", "")
    text = " ".join(text.split())
    if not text:
        return None
    confidences = [float(w.get("conf", 1.0)) for w in words]
    confidence = sum(confidences) / len(confidences) if confidences else 1.0
    if confidence < min_confidence:
        return None
    duration = 0
    if words:
        duration = int(round((float(words[-1].get("end", 0.0)) - float(words[0].get("start", 0.0))) * 1000))
    return Utterance(text=text, confidence=confidence, duration_ms=max(duration, 0))


class Recognizer:
    def __init__(self, model_path: str, sample_rate: int, phrases: list[str] | None, min_confidence: float,
                 factory: Callable[..., object] | None = None):
        if factory is None:
            from vosk import KaldiRecognizer, Model, SetLogLevel  # noqa: PLC0415

            SetLogLevel(-1)
            model = Model(model_path)

            def factory(rate, grammar):
                rec = KaldiRecognizer(model, rate, grammar) if grammar else KaldiRecognizer(model, rate)
                rec.SetWords(True)
                return rec

        grammar = json.dumps(phrases + ["[unk]"]) if phrases else None
        self._rec = factory(sample_rate, grammar)
        self._min_confidence = min_confidence

    def feed(self, chunks: Iterable[bytes]) -> Iterator[Utterance]:
        for chunk in chunks:
            if self._rec.AcceptWaveform(chunk):
                utterance = parse_result(self._rec.Result(), self._min_confidence)
                if utterance is not None:
                    yield utterance
        utterance = parse_result(self._rec.FinalResult(), self._min_confidence)
        if utterance is not None:
            yield utterance


def arecord_command(device: str, sample_rate: int) -> list[str]:
    return ["arecord", "-q", "-D", device, "-f", "S16_LE", "-r", str(sample_rate), "-c", "1", "-t", "raw"]


def microphone_chunks(device: str, sample_rate: int, popen=subprocess.Popen) -> Iterator[bytes]:
    process = popen(arecord_command(device, sample_rate), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        while True:
            chunk = process.stdout.read(CHUNK_BYTES)
            if not chunk:
                error = process.stderr.read().decode("utf-8", "replace").strip() if process.stderr else ""
                raise RuntimeError(f"microphone stopped: {error or 'no audio'}")
            yield chunk
    finally:
        process.kill()
        process.wait(timeout=5)
