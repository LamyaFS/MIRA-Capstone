#!/usr/bin/env bash
set -euo pipefail
BASE=/home/jetson/mira_dashboard
export LD_LIBRARY_PATH=$HOME/freenect2/lib:${LD_LIBRARY_PATH:-}
cd "$BASE"
PY=$(cat config/python)
mkdir -p logs results
bash "$BASE/stop_ai.sh" >/dev/null 2>&1 || true
sleep 1

set -a
. "$BASE/config/assistant.env"
set +a
AI=$BASE/assistant

pose_health() {
  curl -s -m 3 -H "X-MIRA-Agent: 1" http://127.0.0.1:8766/v1/health || true
}

if [ "${ASSISTANT_ENABLED:-false}" = true ]; then
  echo "starting whisper and the llm..."
  nohup "$AI/whisper.cpp/build/bin/whisper-server" -m "$AI/models/$WHISPER_MODEL" --host 127.0.0.1 --port 8770 -l en > logs/whisper.log 2>&1 &
  for _ in $(seq 1 60); do
    curl -s -m 2 -o /dev/null http://127.0.0.1:8770/ && break
    sleep 1
  done
  curl -s -m 60 -o /dev/null -F file=@"$AI/whisper.cpp/samples/jfk.wav" -F response_format=json http://127.0.0.1:8770/inference || true
  GGML_CUDA_ENABLE_UNIFIED_MEMORY=1 nohup "$AI/llama.cpp/build/bin/llama-server" -m "$AI/models/$LLM_MODEL" --host 127.0.0.1 --port 8769 -ngl "${LLM_GPU_LAYERS:-99}" -c "${LLM_CTX:-1024}" --parallel 1 ${LLM_EXTRA:-} > logs/llama.log 2>&1 &
  for _ in $(seq 1 90); do
    curl -sf -m 2 http://127.0.0.1:8769/health >/dev/null && break
    sleep 1
  done
  curl -sf -m 2 http://127.0.0.1:8769/health >/dev/null || echo "llm did not start - see logs/llama.log"
  (cd assistant-service && nohup "$PY" -B -m mira_assistant serve --config ../config/assistant.ini > ../logs/assistant.log 2>&1 &)
  VOICE_CONFIG=../config/voice.ini
else
  grep -v '^whisper_url' config/voice.ini | sed 's/^grammar = false/grammar = true/' > config/voice-no-whisper.ini
  VOICE_CONFIG=../config/voice-no-whisper.ini
fi

echo "starting the pose service (camera + YOLO + recognition + MIRA15)..."
(cd pose-service && nohup "$PY" -B -m pose_service serve --config ../config/pose.ini > ../logs/pose.log 2>&1 &)
POSE=failed
for _ in $(seq 1 120); do
  if pose_health | grep -q '"fps":[0-9]'; then
    echo "pose service running"
    POSE=ok
    break
  fi
  if ! pgrep -f "pose_service serve" >/dev/null; then
    echo "pose service stopped - see logs/pose.log"
    break
  fi
  sleep 1
done

(cd voice-service && nohup "$PY" -B -m mira_voice serve --config "$VOICE_CONFIG" > ../logs/voice.log 2>&1 &)
echo "ai services started"
[ "$POSE" = ok ]
