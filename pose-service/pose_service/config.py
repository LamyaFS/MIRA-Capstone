"""Pose service configuration (INI file)."""

from __future__ import annotations

import configparser
import re
from dataclasses import dataclass, field
from pathlib import Path


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Config:
    model_path: str = ""
    model_sha256: str = "c74227d2fe43d4abaf439c8fa845d1366bfb559907cc50770b66536aec1a9833"
    listen_host: str = "127.0.0.1"
    listen_port: int = 8766
    # Kiosk origins allowed to read predictions (production kiosk, Vite dev server).
    allowed_origins: tuple[str, ...] = field(default=("http://127.0.0.1:8080", "http://127.0.0.1:5173"))
    source: str = "none"  # none | synthetic (camera adapter: later)
    # 4 s windows: chosen from the KIMORE window evaluation (docs/activity-monitor.md).
    window_seconds: float = 4.0
    stride_seconds: float = 1.0
    min_frames: int = 10
    min_joint_fraction: float = 0.8
    # Set when the mirror check reports "x_direction".
    flip_x: bool = False
    mirror_hold_seconds: float = 1.0

    def validate(self) -> "Config":
        # Loopback only: refuse to start on any other address.
        if self.listen_host != "127.0.0.1":
            raise ConfigError("listen_host must be 127.0.0.1")
        if not (1024 <= self.listen_port <= 65535):
            raise ConfigError("listen_port must be 1024-65535")
        for origin in self.allowed_origins:
            if not re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d{2,5}", origin):
                raise ConfigError(f"allowed origin must be a loopback http origin: {origin}")
        if not re.fullmatch(r"[0-9a-f]{64}", self.model_sha256):
            raise ConfigError("model_sha256 must be 64 lowercase hex characters")
        if not self.model_path:
            raise ConfigError("model_path is required")
        if self.source not in ("none", "synthetic"):
            raise ConfigError("source must be none or synthetic")
        if not (1.0 <= self.window_seconds <= 10.0):
            raise ConfigError("window_seconds must be 1-10")
        if not (0.25 <= self.stride_seconds <= self.window_seconds):
            raise ConfigError("stride_seconds must be 0.25 to window_seconds")
        if not (2 <= self.min_frames <= 1000):
            raise ConfigError("min_frames must be 2-1000")
        if not (0 < self.min_joint_fraction <= 1):
            raise ConfigError("min_joint_fraction must be in (0, 1]")
        if not (0.3 <= self.mirror_hold_seconds <= 5):
            raise ConfigError("mirror_hold_seconds must be 0.3-5")
        return self


def load_config(path: str) -> Config:
    parser = configparser.ConfigParser(interpolation=None)
    if not Path(path).is_file():
        raise ConfigError(f"config file not found: {path}")
    parser.read(path, encoding="utf-8")
    section = parser["service"] if parser.has_section("service") else {}
    d = Config()
    try:
        origins = section.get("allowed_origins")
        return Config(
            model_path=section.get("model_path", d.model_path),
            model_sha256=section.get("model_sha256", d.model_sha256).strip().lower(),
            listen_host=section.get("listen_host", d.listen_host),
            listen_port=int(section.get("listen_port", d.listen_port)),
            allowed_origins=tuple(o.strip() for o in origins.split(",") if o.strip()) if origins else d.allowed_origins,
            source=section.get("source", d.source),
            window_seconds=float(section.get("window_seconds", d.window_seconds)),
            stride_seconds=float(section.get("stride_seconds", d.stride_seconds)),
            min_frames=int(section.get("min_frames", d.min_frames)),
            min_joint_fraction=float(section.get("min_joint_fraction", d.min_joint_fraction)),
            flip_x=parser.getboolean("service", "flip_x", fallback=d.flip_x) if parser.has_section("service") else d.flip_x,
            mirror_hold_seconds=float(section.get("mirror_hold_seconds", d.mirror_hold_seconds)),
        ).validate()
    except ValueError as error:
        raise ConfigError(f"invalid value: {error}") from error
