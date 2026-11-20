"""Local read-only feed: GET /v1/health, GET /v1/prediction and
GET /v1/score/<E1..E5>/<from>/<to> (score one set; service times in seconds).

Request checks (same approach as the network agent):
1. The Host header must be the loopback address and port we listen on.
2. Every request needs `X-MIRA-Agent: 1` (a browser cannot send it from
   another site without a CORS preflight, which we refuse).
3. A browser Origin, when present, must be one of the configured kiosk origins.
4. GET only; no query strings; nothing is logged per request.
"""

from __future__ import annotations

import json
import re
import threading
from collections.abc import Callable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .config import Config


# /v1/score/E5/123.40/158.90: exercise, set start and end in service seconds.
SCORE_PATH = re.compile(r"/v1/score/(E[1-5])/(\d{1,7}(?:\.\d{1,3})?)/(\d{1,7}(?:\.\d{1,3})?)")


class LatestMessage:
    """Thread-safe holder for the newest feed message. The window prediction
    changes once per stride; the repetition counters (`reps`) change on every
    camera frame and are merged in when the message is read, so counts are
    always current."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._message: dict | None = None
        self._reps: dict | None = None

    def set(self, message: dict) -> None:
        with self._lock:
            self._message = message

    def set_reps(self, reps: dict) -> None:
        with self._lock:
            self._reps = reps

    def get(self) -> dict | None:
        with self._lock:
            if self._message is None:
                return None
            return {**self._message, "reps": self._reps} if self._reps is not None else self._message


class FeedServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, config: Config, latest: LatestMessage, health: Callable[[], dict], port: int | None = None,
                 scorer=None):
        self.config = config
        self.latest = latest
        self.health = health
        self.scorer = scorer  # scoring.SetScorer or None (scoring off)
        super().__init__((config.listen_host, config.listen_port if port is None else port), FeedHandler)
        bound = self.server_address[1]
        self.allowed_hosts = {f"127.0.0.1:{bound}", f"localhost:{bound}"}


class FeedHandler(BaseHTTPRequestHandler):
    server: FeedServer
    server_version = "MIRA-pose-service"
    sys_version = ""
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:  # noqa: A002 - no per-request logs
        return

    def do_OPTIONS(self) -> None:
        origin = self.headers.get("Origin")
        if not self._host_ok() or origin not in self.server.config.allowed_origins:
            return self._reply(403, {"code": "invalid_request"})
        self._reply(204, None, {
            "Access-Control-Allow-Methods": "GET",
            "Access-Control-Allow-Headers": "X-MIRA-Agent",
            "Access-Control-Max-Age": "600",
            **({"Access-Control-Allow-Private-Network": "true"}
               if self.headers.get("Access-Control-Request-Private-Network") == "true" else {}),
        })

    def do_GET(self) -> None:
        if not self._host_ok():
            return self._reply(403, {"code": "invalid_request"})
        origin = self.headers.get("Origin")
        if origin is not None and origin not in self.server.config.allowed_origins:
            return self._reply(403, {"code": "invalid_request"})
        if self.headers.get("X-MIRA-Agent") != "1":
            return self._reply(403, {"code": "invalid_request"})
        if "?" in self.path:
            return self._reply(400, {"code": "invalid_request"})
        if self.path == "/v1/health":
            return self._reply(200, self.server.health())
        if self.path == "/v1/prediction":
            message = self.server.latest.get()
            return self._reply(200, message) if message is not None else self._reply(204, None)
        score = SCORE_PATH.fullmatch(self.path)
        if score:
            return self._score(score.group(1), float(score.group(2)), float(score.group(3)))
        if self.path.startswith("/v1/score/"):
            return self._reply(400, {"code": "invalid_request"})
        return self._reply(404, {"code": "not_found"})

    def _score(self, code: str, t_from: float, t_to: float) -> None:
        scorer = self.server.scorer
        if scorer is None:
            return self._reply(200, {"v": 1, "exercise": code, "scored": False, "reason": "unavailable"})
        if t_to <= t_from:
            return self._reply(400, {"code": "invalid_request"})
        if not scorer.lock.acquire(blocking=False):
            return self._reply(429, {"code": "busy"})  # one set at a time
        try:
            return self._reply(200, scorer.score(code, t_from, t_to))
        finally:
            scorer.lock.release()

    def do_POST(self) -> None:
        self._reply(405, {"code": "method_not_allowed"})

    do_PUT = do_DELETE = do_PATCH = do_POST  # noqa: N815

    def _host_ok(self) -> bool:
        return self.headers.get("Host") in self.server.allowed_hosts

    def _reply(self, status: int, payload: dict | None, extra: dict | None = None) -> None:
        body = b"" if payload is None else json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        if payload is not None:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if origin and origin in self.server.config.allowed_origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if body:
            self.wfile.write(body)
