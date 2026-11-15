"""Command line:

  check  --config <file>   verify the model file (hash, safe load, strict keys) and exit
  serve  --config <file>   start the local prediction feed on 127.0.0.1
"""

from __future__ import annotations

import argparse
import logging
import sys

from .config import ConfigError, load_config
from .feed import Predictor
from .mirror import MirrorCheck
from .model import ModelError, load_model
from .server import FeedServer, LatestMessage
from .service import Pipeline
from .sources import NullSource, SyntheticSource
from .window import WindowBuffer

log = logging.getLogger("mira.pose")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="pose_service")
    parser.add_argument("command", choices=["check", "serve"])
    parser.add_argument("--config", required=True)
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s", stream=sys.stderr)

    try:
        config = load_config(args.config)
        model = load_model(config.model_path, config.model_sha256)
    except (ConfigError, ModelError) as error:
        print(f"refusing to start: {error}", file=sys.stderr)
        return 2
    print(f"model OK (sha256 {model.sha256[:12]}...)")
    if args.command == "check":
        return 0

    source = SyntheticSource() if config.source == "synthetic" else NullSource()
    if config.source == "synthetic":
        log.warning("SYNTHETIC source: predictions are meaningless (development only)")
    latest = LatestMessage()
    buffer = WindowBuffer(config.window_seconds, config.stride_seconds, config.min_frames, config.min_joint_fraction)
    mirror = MirrorCheck(flip_x=config.flip_x, hold_seconds=config.mirror_hold_seconds)
    pipeline = Pipeline(source, buffer, Predictor(model, config.window_seconds, config.flip_x), latest, mirror)
    pipeline.start()

    def health() -> dict:
        return {"ok": True, "modelSha256": model.sha256, "source": source.name,
                "mirrorCheck": mirror.state, "mirrorReason": mirror.reason}

    server = FeedServer(config, latest, health)
    log.info("prediction feed on %s:%d (source %s)", config.listen_host, config.listen_port, source.name)
    log.warning(mirror.describe())  # the kiosk ignores predictions until this passes
    try:
        server.serve_forever()
    finally:
        pipeline.stop()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
