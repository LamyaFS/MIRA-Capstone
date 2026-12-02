#!/usr/bin/env bash
BASE=/home/jetson/mira_dashboard
show() {
  local name=$1 url=$2
  local body
  body=$(curl -s -m 3 -H "X-MIRA-Agent: 1" "$url" || true)
  echo "== $name: ${body:-not running}"
}
show "pose service " http://127.0.0.1:8766/v1/health
show "voice service" http://127.0.0.1:8767/v1/health
echo "== dashboard   : $(curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/ || echo 'not running')"
for log in pose voice; do
  echo "== last lines of logs/$log.log"
  tail -n 6 "$BASE/logs/$log.log" 2>/dev/null || true
done
