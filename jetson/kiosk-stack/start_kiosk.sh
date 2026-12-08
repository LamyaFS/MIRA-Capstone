#!/usr/bin/env bash
set -euo pipefail
BASE=/home/jetson/mira_dashboard
cd "$BASE"
mkdir -p logs
pkill -f mira_kiosk_profile || true
pkill -f "http.server 8080" || true
pkill -f "mira_mission_agent serve" || true
bash "$BASE/stop_ai.sh" >/dev/null 2>&1 || true
sleep 1

(cd mission-agent && nohup python3 -B -m mira_mission_agent serve --config ../config/mission.ini > ../logs/mission.log 2>&1 &)
nohup python3 -m http.server 8080 --bind 127.0.0.1 --directory "$BASE/kiosk_dist" > logs/http.log 2>&1 &

SINK=${KIOSK_SINK:-alsa_output.platform-3510000.hda.HiFi__hw_HDA_3__sink}
if pactl list short sinks 2>/dev/null | grep -q "$SINK"; then
  pactl set-default-sink "$SINK"
  pactl set-sink-mute "$SINK" 0
  systemctl --user restart speech-dispatcher 2>/dev/null || true
else
  echo "audio: $SINK not found (monitor off or unplugged?)"
fi

sleep 2
DISPLAY=${KIOSK_DISPLAY:-:1} MOZ_USE_XINPUT2=1 nohup firefox --kiosk --no-remote --profile /home/jetson/mira_kiosk_profile \
  http://127.0.0.1:8080 > logs/firefox.log 2>&1 &
sleep 3
echo "== mission agent: $(curl -s -m 3 -H 'X-MIRA-Agent: 1' http://127.0.0.1:8771/v1/mission || echo 'not running')"
echo "== dashboard    : $(curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/ || echo 'not running')"
