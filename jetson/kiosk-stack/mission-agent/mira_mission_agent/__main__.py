from __future__ import annotations

import argparse
import json
import logging
import sys
import urllib.request

from .config import load
from .mission import Mission
from .server import MissionServer
from .steps import RealSteps, find_uwb_port


IDLE_STATES = ("idle", "docked", "failed", "return_failed")


def agent_state(port: int) -> str | None:
    request = urllib.request.Request("http://127.0.0.1:%d/v1/mission" % port, headers={"X-MIRA-Agent": "1"})
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            return str(json.load(response).get("state"))
    except (OSError, ValueError):
        return None


def stack_command(settings, command: str) -> int:
    state = agent_state(settings.listen_port)
    if state is not None and state not in IDLE_STATES:
        print("refusing: a mission is running (state %s)" % state, file=sys.stderr)
        return 3
    steps = RealSteps(settings)
    if command == "stack-stop":
        steps.stop_stack()
        print("STACK STOPPED")
        return 0
    error = steps.start_stack(lambda detail: print("..", detail, flush=True))
    if error:
        print("STACK FAILED: %s" % error)
        return 1
    print("STACK READY")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="mira_mission_agent")
    parser.add_argument("command", choices=["serve", "check", "stack-start", "stack-stop"])
    parser.add_argument("--config", required=True)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    try:
        settings = load(args.config)
    except ValueError as error:
        print("refusing to start: %s" % error, file=sys.stderr)
        return 2
    if args.command == "check":
        port = find_uwb_port()
        summary = "config OK; undock %s %.2f m, standoff %.1f m, return %s, predock %.1f m, dock %s, approach '%s'"
        print(summary % (settings.undock, settings.undock_distance_m, settings.standoff_m, settings.return_home,
                         settings.predock_m, settings.dock, settings.approach_args))
        print("UWB anchor: %s" % (port or "NOT FOUND"))
        return 0
    if args.command in ("stack-start", "stack-stop"):
        logging.getLogger().setLevel(logging.WARNING)
        return stack_command(settings, args.command)
    mission = Mission(RealSteps(settings), stop_stack_after=settings.stop_stack_after,
                      return_home=settings.return_home)
    server = MissionServer(settings, mission)
    logging.getLogger("mira.mission").info("listening on %s:%d", settings.listen_host, server.server_address[1])
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
