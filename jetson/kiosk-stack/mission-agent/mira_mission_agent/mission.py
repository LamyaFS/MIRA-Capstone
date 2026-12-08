from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from typing import Callable, Protocol

log = logging.getLogger("mira.mission")

ACTIVE = {
    "starting_robot", "undocking", "searching", "starting_ai", "session", "failed",
    "stopping_ai", "returning", "docking",
}
DONE = {"idle", "docked", "return_failed"}
ENDABLE_WAIT = 0.2


class Steps(Protocol):
    def start_stack(self, on_detail: Callable[[str], None]) -> str | None: ...
    def undock(self, on_detail: Callable[[str], None]) -> str | None: ...
    def approach(self, on_detail: Callable[[str], None]) -> str: ...
    def interrupt_approach(self) -> None: ...
    def start_ai(self, on_detail: Callable[[str], None]) -> str | None: ...
    def stop_ai(self) -> None: ...
    def return_home(self, on_detail: Callable[[str], None], on_docking: Callable[[], None]) -> str | None: ...
    def stop_stack(self) -> None: ...


class Failed(Exception):
    pass


@dataclass
class Status:
    state: str = "idle"
    detail: str = ""
    session_id: str | None = None
    error: str | None = None
    updated: float = field(default_factory=time.time)

    def as_json(self) -> dict:
        return {
            "state": self.state,
            "detail": self.detail,
            "sessionId": self.session_id,
            "error": self.error,
            "updatedAt": self.updated,
        }


class Mission:
    def __init__(self, steps: Steps, *, stop_stack_after: bool = True, return_home: bool = True):
        self._steps = steps
        self._return_home = return_home
        self._stop_stack_after = stop_stack_after
        self._lock = threading.Lock()
        self._status = Status()
        self._end = threading.Event()
        self._here = threading.Event()
        self._thread: threading.Thread | None = None
        self._approaching = False

    def status(self) -> dict:
        with self._lock:
            return self._status.as_json()

    def _set(self, state: str, detail: str = "", error: str | None = None) -> None:
        with self._lock:
            self._status.state = state
            self._status.detail = detail
            if error is not None:
                self._status.error = error
            self._status.updated = time.time()
        log.info("state %s%s%s", state, ": " + detail if detail else "", " (" + error + ")" if error else "")

    def _detail(self, text: str) -> None:
        with self._lock:
            self._status.detail = text[:200]
            self._status.updated = time.time()

    def start(self, session_id: str) -> tuple[bool, str]:
        with self._lock:
            state = self._status.state
            if state in ACTIVE:
                if self._status.session_id == session_id:
                    return True, "already running for this session"
                return False, "busy with another session"
            if state in DONE and self._status.session_id == session_id and state != "idle":
                return True, "this session already ended"
            self._status = Status(state="starting_robot", session_id=session_id)
            self._end.clear()
            self._here.clear()
            self._thread = threading.Thread(target=self._run, name="mission", daemon=True)
            self._thread.start()
        log.info("mission started for session %s", session_id)
        return True, "started"

    def here(self, session_id: str) -> tuple[bool, str]:
        with self._lock:
            if self._status.session_id != session_id or self._status.state != "failed":
                return False, "only possible after MIRA could not come to the patient"
        self._here.set()
        return True, "starting the session here"

    def end(self, session_id: str, reason: str) -> tuple[bool, str]:
        with self._lock:
            if self._status.session_id != session_id or self._status.state not in ACTIVE:
                return True, "nothing to end"
            self._end.set()
            approaching = self._approaching
        log.info("session %s ended (%s)", session_id, reason)
        if approaching:
            self._steps.interrupt_approach()
        return True, "returning"

    def wait(self, timeout: float | None = None) -> None:
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _ended(self) -> bool:
        return self._end.is_set()

    def _run(self) -> None:
        stack = False
        left_dock = False
        ai = False
        try:
            try:
                stack = True
                error = self._steps.start_stack(self._detail)
                if error:
                    raise Failed(error)
                if not self._ended():
                    self._set("undocking")
                    error = self._steps.undock(self._detail)
                    if error:
                        raise Failed(error)
                    left_dock = True
                if not self._ended():
                    self._set("searching")
                    with self._lock:
                        self._approaching = not self._ended()
                    try:
                        result = self._steps.approach(self._detail) if self._approaching else "stopped"
                    finally:
                        with self._lock:
                            self._approaching = False
                    if not self._ended() and result not in ("found", "staying"):
                        raise Failed("patient not reached (%s)" % result)
                if not self._ended():
                    self._set("starting_ai")
                    ai = True
                    error = self._steps.start_ai(self._detail)
                    if error:
                        raise Failed(error)
                    self._set("session")
            except Failed as failure:
                self._set("failed", error=str(failure))
                while not self._ended() and not self._here.is_set():
                    self._end.wait(ENDABLE_WAIT)
                if self._here.is_set() and not self._ended():
                    self._set("starting_ai")
                    ai = True
                    error = self._steps.start_ai(self._detail)
                    self._set("session", error=error)
            while not self._ended():
                self._end.wait(ENDABLE_WAIT)
            if ai:
                self._set("stopping_ai")
                self._steps.stop_ai()
            outcome = "docked"
            if left_dock and self._return_home:
                self._set("returning")
                error = self._steps.return_home(self._detail, lambda: self._set("docking"))
                if error:
                    outcome = "return_failed"
                    self._set("return_failed", error=error)
            if stack and self._stop_stack_after and outcome == "docked":
                self._steps.stop_stack()
            if outcome == "docked":
                self._set("docked" if left_dock and self._return_home else "idle")
        except Exception as error:  # noqa: BLE001
            log.exception("mission crashed")
            self._set("return_failed", error="mission error: %s" % error)
