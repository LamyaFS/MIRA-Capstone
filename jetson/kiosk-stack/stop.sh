#!/usr/bin/env bash
pkill -f mira_kiosk_profile || true
pkill -f "pose_service serve" || true
pkill -f "mira_voice serve" || true
pkill -f "http.server 8080" || true
echo "stopped"
