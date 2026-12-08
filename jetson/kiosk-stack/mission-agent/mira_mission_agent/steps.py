from __future__ import annotations

import glob
import json
import logging
import os
import shlex
import subprocess
import threading
import time
from typing import Callable

from .config import MissionSettings

log = logging.getLogger("mira.mission.steps")

STOP_ROS = (
    'pkill -INT -f "[r]os2 launch"; pkill -INT -f "[r]os2 run"; pkill -INT -f "[m]ira_tools/"; sleep 6; '
    'pkill -9 -f "[-]-ros-args"; pkill -9 -f "[r]os2 launch"; pkill -9 -f "[r]os2 run"; '
    'pkill -9 -f "[m]ira_tools/"; true'
)


def find_uwb_port(pattern: str = "/dev/serial/by-path/*port0") -> str | None:
    for path in sorted(glob.glob(pattern)):
        if os.path.basename(os.path.realpath(path)).startswith("ttyUSB"):
            return path
    return None


class RealSteps:
    def __init__(self, settings: MissionSettings, runner=subprocess.Popen):
        self._s = settings
        self._popen = runner
        self._approach_lock = threading.Lock()

    def _container(self, command: str) -> list[str]:
        return ["docker", "exec", self._s.container, "bash", "-c", "%s; %s" % (self._s.ros_setup, command)]

    def _stream(self, argv: list[str], on_line: Callable[[str], None] | None, timeout: float | None) -> int:
        log.info("run: %s", " ".join(shlex.quote(a) for a in argv[-1:]))
        process = self._popen(argv, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        timer = None
        if timeout:
            timer = threading.Timer(timeout, process.kill)
            timer.start()
        try:
            assert process.stdout is not None
            for raw in process.stdout:
                line = raw.rstrip()
                if not line:
                    continue
                log.info("  %s", line)
                if on_line:
                    on_line(line)
            return process.wait()
        finally:
            if timer:
                timer.cancel()

    def _ros(self, command: str, on_line=None, timeout: float | None = None) -> int:
        return self._stream(self._container(command), on_line, timeout)

    def _tool(self, name: str, args: str) -> str:
        return "python3 -u %s/%s %s" % (self._s.tools_dir, name, args)

    def _launch(self, name: str, command: str) -> None:
        logs = self._s.ros_log_dir
        full = "mkdir -p %s; exec %s > %s/%s.log 2>&1" % (logs, command, logs, name)
        subprocess.run(["docker", "exec", "-d", self._s.container, "bash", "-c",
                        "%s; %s" % (self._s.ros_setup, full)], check=True, timeout=30)

    def start_stack(self, on_detail):
        self.stop_stack()
        port = find_uwb_port()
        if port is None:
            return "UWB anchor not found (no ttyUSB under /dev/serial/by-path)"
        uwb = ("ros2 run mira_uwb mira_uwb_node --ros-args -r __node:=mira_uwb --params-file "
               "/home/ws/ugv_ws/install/mira_uwb/share/mira_uwb/config/uwb.yaml -p port:=%s" % port)
        stages = (
            ("base", "ros2 launch mira_base_bridge mira_base.launch.py", "robot base"),
            ("camera", "ros2 launch mira_perception perception.launch.py start_camera:=true", "camera"),
            ("nav", "ros2 launch mira_navigation navigation.launch.py", "navigation"),
            ("uwb", uwb, "UWB"),
            ("dock", "ros2 launch mira_docking docking.launch.py", "docking"),
        )
        for stage, command, label in stages:
            on_detail("starting %s" % label)
            try:
                self._launch(stage, command)
            except (subprocess.SubprocessError, OSError) as error:
                return "could not start %s: %s" % (label, error)
            code = self._ros(self._tool("mission_ready.py", "%s --timeout %d" % (stage, self._s.ready_timeout_s)),
                             on_detail, self._s.ready_timeout_s + 30)
            if code != 0:
                return "%s did not become ready (see %s/%s.log)" % (label, self._s.ros_log_dir, stage)
        return None

    def undock(self, on_detail):
        args = "--pose-file %s --distance %.2f --speed %.2f" % (
            self._s.pose_file, self._s.undock_distance_m, self._s.undock_speed_mps)
        if not self._s.undock:
            args += " --no-move"
        code = self._ros(self._tool("mission_undock.py", args), on_detail, 90)
        return None if code == 0 else "could not move away from the dock"

    def approach(self, on_detail):
        result_host = self._s.host_path(self._s.result_file)
        subprocess.run(["docker", "exec", self._s.container, "rm", "-f", self._s.result_file],
                       check=False, timeout=15)
        if os.path.exists(result_host):
            return "no result"
        args = "--standoff %.2f --result-file %s %s" % (self._s.standoff_m, self._s.result_file, self._s.approach_args)
        self._ros(self._tool("uwb_once_goal.py", args.strip()), on_detail, None)
        try:
            with open(result_host, encoding="utf-8") as handle:
                return str(json.load(handle).get("result", "unknown"))
        except (OSError, ValueError):
            return "no result"

    def interrupt_approach(self):
        subprocess.run(["docker", "exec", self._s.container, "pkill", "-INT", "-f", "[u]wb_once_goal.py"],
                       check=False, timeout=15)

    def start_ai(self, on_detail):
        code = self._stream(["bash", self._s.ai_start], on_detail, 600)
        return None if code == 0 else "AI services did not start (see logs)"

    def stop_ai(self):
        self._stream(["bash", self._s.ai_stop], None, 60)

    def return_home(self, on_detail, on_docking):
        def line(text: str) -> None:
            on_detail(text)
            if text.startswith("RETURN: at the pre-dock pose"):
                on_docking()

        args = "--pose-file %s --predock %.2f" % (self._s.pose_file, self._s.predock_m)
        if not self._s.dock:
            args += " --no-dock"
        code = self._ros(self._tool("mission_return.py", args), line, 900)
        return None if code == 0 else "MIRA did not get back to the dock"

    def stop_stack(self):
        subprocess.run(["docker", "exec", self._s.container, "bash", "-c", STOP_ROS], check=False, timeout=60)
        time.sleep(1)
