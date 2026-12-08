from __future__ import annotations

import http.client
import json
import os
import tempfile
import threading
import time
import unittest

from mira_mission_agent.config import MissionSettings, load
from mira_mission_agent.mission import Mission
from mira_mission_agent.server import MissionServer


class FakeSteps:
    def __init__(self, *, stack=None, undock=None, approach="found", ai=None, back=None):
        self.calls: list[str] = []
        self.results = {"stack": stack, "undock": undock, "ai": ai, "back": back}
        self.approach_result = approach
        self.release = threading.Event()
        self.block_approach = False

    def start_stack(self, on_detail):
        self.calls.append("stack")
        on_detail("starting robot base")
        return self.results["stack"]

    def undock(self, on_detail):
        self.calls.append("undock")
        return self.results["undock"]

    def approach(self, on_detail):
        self.calls.append("approach")
        if self.block_approach:
            self.release.wait(5)
            return "stopped"
        return self.approach_result

    def interrupt_approach(self):
        self.calls.append("interrupt")
        self.release.set()

    def start_ai(self, on_detail):
        self.calls.append("ai_start")
        return self.results["ai"]

    def stop_ai(self):
        self.calls.append("ai_stop")

    def return_home(self, on_detail, on_docking):
        self.calls.append("return")
        on_docking()
        return self.results["back"]

    def stop_stack(self):
        self.calls.append("stack_stop")


def wait_for(mission, state, timeout=3.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if mission.status()["state"] == state:
            return True
        time.sleep(0.01)
    return False


class MissionTest(unittest.TestCase):
    def test_full_mission_in_order(self):
        steps = FakeSteps()
        mission = Mission(steps)
        self.assertEqual(mission.start("s1"), (True, "started"))
        self.assertTrue(wait_for(mission, "session"))
        self.assertEqual(steps.calls, ["stack", "undock", "approach", "ai_start"])
        mission.end("s1", "completed")
        mission.wait(3)
        self.assertEqual(steps.calls, ["stack", "undock", "approach", "ai_start", "ai_stop", "return", "stack_stop"])
        self.assertEqual(mission.status()["state"], "docked")

    def test_start_is_idempotent_and_busy_for_other_session(self):
        steps = FakeSteps()
        mission = Mission(steps)
        mission.start("s1")
        self.assertTrue(wait_for(mission, "session"))
        self.assertEqual(mission.start("s1"), (True, "already running for this session"))
        self.assertFalse(mission.start("s2")[0])
        mission.end("s1", "completed")
        mission.wait(3)
        self.assertEqual(mission.start("s1"), (True, "this session already ended"))
        self.assertTrue(mission.start("s2")[0])
        mission.end("s2", "completed")
        mission.wait(3)

    def test_end_while_searching_stops_search_and_returns_without_ai(self):
        steps = FakeSteps()
        steps.block_approach = True
        mission = Mission(steps)
        mission.start("s1")
        self.assertTrue(wait_for(mission, "searching"))
        time.sleep(0.05)
        mission.end("s1", "ended_elsewhere")
        mission.wait(3)
        self.assertEqual(steps.calls, ["stack", "undock", "approach", "interrupt", "return", "stack_stop"])
        self.assertEqual(mission.status()["state"], "docked")

    def test_stack_failure_waits_then_here_starts_session_without_return(self):
        steps = FakeSteps(stack="UWB anchor not found")
        mission = Mission(steps)
        mission.start("s1")
        self.assertTrue(wait_for(mission, "failed"))
        self.assertEqual(mission.status()["error"], "UWB anchor not found")
        self.assertFalse(mission.here("other")[0])
        self.assertTrue(mission.here("s1")[0])
        self.assertTrue(wait_for(mission, "session"))
        mission.end("s1", "completed")
        mission.wait(3)
        self.assertEqual(steps.calls, ["stack", "ai_start", "ai_stop", "stack_stop"])
        self.assertEqual(mission.status()["state"], "idle")

    def test_patient_not_reached_fails_and_end_returns_home(self):
        steps = FakeSteps(approach="not_found")
        mission = Mission(steps)
        mission.start("s1")
        self.assertTrue(wait_for(mission, "failed"))
        mission.end("s1", "ended")
        mission.wait(3)
        self.assertEqual(steps.calls, ["stack", "undock", "approach", "return", "stack_stop"])

    def test_return_failure_keeps_stack_running(self):
        steps = FakeSteps(back="MIRA did not get back to the dock")
        mission = Mission(steps)
        mission.start("s1")
        self.assertTrue(wait_for(mission, "session"))
        mission.end("s1", "completed")
        mission.wait(3)
        self.assertNotIn("stack_stop", steps.calls)
        self.assertEqual(mission.status()["state"], "return_failed")

    def test_no_return_when_disabled(self):
        steps = FakeSteps()
        mission = Mission(steps, return_home=False)
        mission.start("s1")
        self.assertTrue(wait_for(mission, "session"))
        mission.end("s1", "completed")
        mission.wait(3)
        self.assertEqual(steps.calls, ["stack", "undock", "approach", "ai_start", "ai_stop", "stack_stop"])
        self.assertEqual(mission.status()["state"], "idle")

    def test_end_for_unknown_session_does_nothing(self):
        steps = FakeSteps()
        mission = Mission(steps)
        self.assertEqual(mission.end("s9", "ended"), (True, "nothing to end"))
        self.assertEqual(steps.calls, [])


class ConfigTest(unittest.TestCase):
    def write(self, text):
        handle = tempfile.NamedTemporaryFile("w", suffix=".ini", delete=False, encoding="utf-8")
        handle.write(text)
        handle.close()
        self.addCleanup(os.remove, handle.name)
        return handle.name

    def test_shipped_config_loads(self):
        here = os.path.dirname(os.path.abspath(__file__))
        settings = load(os.path.join(here, "..", "..", "config", "mission.ini"))
        self.assertEqual(settings.undock_distance_m, 0.6)
        self.assertEqual(settings.standoff_m, 3.0)
        self.assertTrue(settings.dock)

    def test_rejects_unsafe_values(self):
        for text in ("undock_speed_mps = 0.2", "listen_host = 0.0.0.0", "undock_distance_m = 3", "colour = red"):
            with self.assertRaises(ValueError):
                load(self.write("[mission]\n%s\n" % text))

    def test_host_path(self):
        settings = MissionSettings()
        self.assertEqual(settings.host_path("/home/ws/mira_logs/x.json"), "/home/jetson/mira_logs/x.json")


class ServerTest(unittest.TestCase):
    def setUp(self):
        self.steps = FakeSteps()
        self.mission = Mission(self.steps)
        self.server = MissionServer(MissionSettings(), self.mission, port=0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        base = {"Host": "127.0.0.1:%d" % self.port, "X-MIRA-Agent": "1", "Origin": "http://127.0.0.1:8080"}
        if body is not None:
            base["Content-Type"] = "application/json"
        base.update(headers or {})
        data = None if body is None else json.dumps(body)
        conn.request(method, path, body=data, headers={k: v for k, v in base.items() if v is not None})
        response = conn.getresponse()
        raw = response.read()
        conn.close()
        return response.status, (json.loads(raw) if raw else None)

    def test_start_status_end(self):
        status, payload = self.request("POST", "/v1/mission/start", {"sessionId": "abc-123"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["sessionId"], "abc-123")
        self.assertTrue(wait_for(self.mission, "session"))
        status, payload = self.request("GET", "/v1/mission")
        self.assertEqual((status, payload["state"]), (200, "session"))
        status, _ = self.request("POST", "/v1/mission/end", {"sessionId": "abc-123", "reason": "completed"})
        self.assertEqual(status, 200)
        self.mission.wait(3)
        self.assertEqual(self.mission.status()["state"], "docked")

    def test_rejects_bad_requests(self):
        self.assertEqual(self.request("GET", "/v1/mission", headers={"X-MIRA-Agent": None})[0], 403)
        self.assertEqual(self.request("GET", "/v1/mission", headers={"Origin": "http://evil"})[0], 403)
        self.assertEqual(self.request("GET", "/v1/mission", headers={"Host": "example.com"})[0], 403)
        self.assertEqual(self.request("POST", "/v1/mission/start", {"sessionId": "a b"})[0], 400)
        self.assertEqual(self.request("POST", "/v1/mission/start", {"sessionId": "x"}, {"Origin": None})[0], 403)
        self.assertEqual(self.request("POST", "/v1/mission/end", {"sessionId": "x", "reason": "DROP;"})[0], 400)
        self.assertEqual(self.request("POST", "/v1/mission/fly", {"sessionId": "x"})[0], 404)
        self.assertEqual(self.steps.calls, [])

    def test_preflight_only_for_kiosk_origin(self):
        self.assertEqual(self.request("OPTIONS", "/v1/mission/start")[0], 204)
        self.assertEqual(self.request("OPTIONS", "/v1/mission/start", headers={"Origin": "http://evil"})[0], 403)


if __name__ == "__main__":
    unittest.main()


class StackCommandTest(unittest.TestCase):
    def setUp(self):
        import contextlib
        import io
        quiet = contextlib.redirect_stdout(io.StringIO())
        quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def test_refuses_while_mission_runs(self):
        from unittest import mock
        from mira_mission_agent import __main__ as cli
        with mock.patch.object(cli, "agent_state", return_value="searching"), \
                mock.patch.object(cli, "RealSteps") as steps:
            self.assertEqual(cli.stack_command(MissionSettings(), "stack-start"), 3)
            steps.assert_not_called()

    def test_starts_when_idle_or_agent_absent(self):
        from unittest import mock
        from mira_mission_agent import __main__ as cli
        for state in ("idle", None):
            with mock.patch.object(cli, "agent_state", return_value=state), \
                    mock.patch.object(cli, "RealSteps") as steps:
                steps.return_value.start_stack.return_value = None
                self.assertEqual(cli.stack_command(MissionSettings(), "stack-start"), 0)
                steps.return_value.start_stack.assert_called_once()

    def test_reports_failure(self):
        from unittest import mock
        from mira_mission_agent import __main__ as cli
        with mock.patch.object(cli, "agent_state", return_value="docked"), \
                mock.patch.object(cli, "RealSteps") as steps:
            steps.return_value.start_stack.return_value = "camera did not become ready"
            self.assertEqual(cli.stack_command(MissionSettings(), "stack-start"), 1)
