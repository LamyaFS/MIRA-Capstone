#!/usr/bin/env bash
set -euo pipefail
BASE=/home/jetson/mira_dashboard
export LD_LIBRARY_PATH=$HOME/freenect2/lib:${LD_LIBRARY_PATH:-}
cd "$BASE"
PY=$(cat config/python)
mkdir -p logs results
bash "$BASE/stop.sh" >/dev/null 2>&1 || true
sleep 1

(cd pose-service && nohup "$PY" -B -m pose_service serve --config ../config/pose.ini > ../logs/pose.log 2>&1 &)
(cd voice-service && nohup "$PY" -B -m mira_voice serve --config ../config/voice.ini > ../logs/voice.log 2>&1 &)
nohup python3 -m http.server 8080 --bind 127.0.0.1 --directory "$BASE/kiosk_dist" > logs/http.log 2>&1 &

echo "waiting for the services..."
for _ in $(seq 1 60); do
  if curl -s -o /dev/null -H "X-MIRA-Agent: 1" http://127.0.0.1:8766/v1/health; then
    break
  fi
  sleep 1
done

DISPLAY=${KIOSK_DISPLAY:-:1} MOZ_USE_XINPUT2=1 nohup firefox --kiosk --no-remote --profile /home/jetson/mira_kiosk_profile \
  http://127.0.0.1:8080 > logs/firefox.log 2>&1 &
sleep 2
bash "$BASE/status.sh"
