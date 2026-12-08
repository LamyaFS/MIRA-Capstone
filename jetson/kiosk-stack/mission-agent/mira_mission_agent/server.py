from __future__ import annotations

import json
import logging
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .config import MissionSettings
from .mission import Mission

log = logging.getLogger("mira.mission.server")

MAX_BODY = 1024
SESSION_ID = re.compile(r"^[A-Za-z0-9-]{1,64}$")
REASON = re.compile(r"^[a-z_]{1,32}$")
ACTIONS = ("start", "here", "end")


class MissionServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, settings: MissionSettings, mission: Mission, port: int | None = None):
        self.settings = settings
        self.mission = mission
        super().__init__((settings.listen_host, settings.listen_port if port is None else port), MissionHandler)
        bound = self.server_address[1]
        self.allowed_hosts = {f"127.0.0.1:{bound}", f"localhost:{bound}"}


def parse_request(action: str, body: dict) -> tuple[str, str]:
    session_id = body.get("sessionId")
    if not isinstance(session_id, str) or not SESSION_ID.match(session_id):
        raise ValueError("sessionId")
    reason = body.get("reason", "ended")
    if action == "end" and (not isinstance(reason, str) or not REASON.match(reason)):
        raise ValueError("reason")
    return session_id, reason if isinstance(reason, str) else "ended"


class MissionHandler(BaseHTTPRequestHandler):
    server: MissionServer
    server_version = "MIRA-mission-agent"
    sys_version = ""
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def do_OPTIONS(self) -> None:
        if not self._host_ok() or self.headers.get("Origin") != self.server.settings.allowed_origin:
            return self._reply(403, {"code": "invalid_request"})
        self._reply(204, None, {
            "Access-Control-Allow-Methods": "GET, POST",
            "Access-Control-Allow-Headers": "Content-Type, X-MIRA-Agent",
            "Access-Control-Max-Age": "600",
            **({"Access-Control-Allow-Private-Network": "true"}
               if self.headers.get("Access-Control-Request-Private-Network") == "true" else {}),
        })

    def _allowed(self) -> bool:
        origin = self.headers.get("Origin")
        return (self._host_ok() and (origin is None or origin == self.server.settings.allowed_origin)
                and self.headers.get("X-MIRA-Agent") == "1")

    def do_GET(self) -> None:
        if not self._allowed():
            return self._reply(403, {"code": "invalid_request"})
        if self.path == "/v1/health":
            return self._reply(200, {"ok": True})
        if self.path == "/v1/mission":
            return self._reply(200, self.server.mission.status())
        return self._reply(404, {"code": "not_found"})

    def do_POST(self) -> None:
        if not self._allowed() or self.headers.get("Origin") != self.server.settings.allowed_origin:
            return self._reply(403, {"code": "invalid_request"})
        match = re.fullmatch(r"/v1/mission/(start|here|end)", self.path)
        if not match:
            return self._reply(404, {"code": "not_found"})
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
            return self._reply(415, {"code": "unsupported_media_type"})
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = -1
        if not 0 < length <= MAX_BODY:
            return self._reply(413 if length > MAX_BODY else 400, {"code": "invalid_request"})
        action = match.group(1)
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(body, dict):
                raise ValueError("body")
            session_id, reason = parse_request(action, body)
        except ValueError:
            return self._reply(400, {"code": "invalid_request"})
        mission = self.server.mission
        if action == "start":
            ok, message = mission.start(session_id)
        elif action == "here":
            ok, message = mission.here(session_id)
        else:
            ok, message = mission.end(session_id, reason)
        log.info("%s %s -> %s", action, session_id, message)
        payload = {**mission.status(), "message": message}
        return self._reply(200 if ok else 409, payload)

    do_PUT = do_DELETE = do_PATCH = lambda self: self._reply(405, {"code": "method_not_allowed"})  # noqa: E731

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
        if origin == self.server.settings.allowed_origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if body:
            self.wfile.write(body)
