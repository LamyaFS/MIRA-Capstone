#!/usr/bin/env bash
pkill -f "pose_service serve" || true
pkill -f "mira_voice serve" || true
pkill -f "mira_assistant serve" || true
pkill -f "llama-server .*--port 8769" || true
pkill -f "whisper-server .*--port 8770" || true
for _ in $(seq 1 15); do
  pgrep -f "pose_service serve|llama-server .*--port 8769|whisper-server .*--port 8770" >/dev/null || break
  sleep 1
done
echo "ai services stopped"
