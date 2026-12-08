#!/usr/bin/env bash
set -euo pipefail
BASE=$(cd "$(dirname "$0")" && pwd)
case "${1:-}" in
  start) cmd=stack-start ;;
  stop) cmd=stack-stop ;;
  *) echo "usage: $0 start|stop"; exit 2 ;;
esac
cd "$BASE/mission-agent"
exec python3 -B -m mira_mission_agent "$cmd" --config ../config/mission.ini
