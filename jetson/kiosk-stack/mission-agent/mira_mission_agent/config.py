from __future__ import annotations

import configparser
from dataclasses import dataclass

CONTAINER_HOME = "/home/ws"
HOST_HOME = "/home/jetson"


@dataclass(frozen=True)
class MissionSettings:
    listen_host: str = "127.0.0.1"
    listen_port: int = 8771
    allowed_origin: str = "http://127.0.0.1:8080"
    container: str = "ugv_jetson_ros_humble"
    ros_setup: str = "source /opt/ros/humble/setup.bash; source /home/ws/ugv_ws/install/setup.bash"
    tools_dir: str = "/home/ws/mira_tools"
    ros_log_dir: str = "/home/ws/mira_logs/stack"
    pose_file: str = "/home/ws/mira_logs/mission/start_pose.json"
    result_file: str = "/home/ws/mira_logs/mission/approach_result.json"
    ready_timeout_s: int = 90
    undock: bool = True
    undock_distance_m: float = 0.6
    undock_speed_mps: float = 0.07
    standoff_m: float = 3.0
    approach_args: str = ""
    predock_m: float = 1.0
    return_home: bool = True
    dock: bool = True
    stop_stack_after: bool = True
    ai_start: str = "/home/jetson/mira_dashboard/start_ai.sh"
    ai_stop: str = "/home/jetson/mira_dashboard/stop_ai.sh"

    def host_path(self, container_path: str) -> str:
        if container_path.startswith(CONTAINER_HOME + "/"):
            return HOST_HOME + container_path[len(CONTAINER_HOME):]
        return container_path

    def validate(self) -> None:
        if self.listen_host != "127.0.0.1":
            raise ValueError("listen_host must be 127.0.0.1")
        if not 0.0 < self.undock_speed_mps <= 0.08:
            raise ValueError("undock_speed_mps must be above 0 and at most 0.08")
        if not 0.0 <= self.undock_distance_m <= 1.5:
            raise ValueError("undock_distance_m must be between 0 and 1.5")
        if self.standoff_m <= 0.5 or self.predock_m <= 0.3:
            raise ValueError("standoff_m and predock_m are too small")


def load(path: str) -> MissionSettings:
    parser = configparser.ConfigParser()
    if not parser.read(path, encoding="utf-8"):
        raise ValueError("config file not found: %s" % path)
    section = parser["mission"] if parser.has_section("mission") else {}
    defaults = MissionSettings()
    values = {}
    for name, default in defaults.__dict__.items():
        if name not in section:
            continue
        raw = section[name]
        if isinstance(default, bool):
            values[name] = parser.getboolean("mission", name)
        elif isinstance(default, int):
            values[name] = int(raw)
        elif isinstance(default, float):
            values[name] = float(raw)
        else:
            values[name] = raw
    unknown = set(section) - set(defaults.__dict__)
    if unknown:
        raise ValueError("unknown settings in [mission]: %s" % ", ".join(sorted(unknown)))
    settings = MissionSettings(**values)
    settings.validate()
    return settings
