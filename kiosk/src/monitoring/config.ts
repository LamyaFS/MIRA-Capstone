// Activity monitor configuration (pure; read from the Vite environment in
// env.ts). The feature is OFF unless VITE_MIRA_MONITOR_ENABLED is exactly
// "true". All thresholds are uncalibrated placeholders (docs/activity-monitor.md).

import { isLoopbackUrl } from '../network/agentSelection.ts';

export const DEFAULT_FEED_URL = 'http://127.0.0.1:8766';

export interface MonitorConfig {
  enabled: boolean;
  simulated: boolean; // development builds only
  feedUrl: string;
  minConfidence: number;
  mismatchMs: number;
  minMismatchWindows: number;
  cooldownMs: number;
  noticeMs: number;
  minJointFraction: number;
  staleMs: number;
}

export interface MonitorEnv {
  production: boolean;
  enabled?: string;
  simulated?: string;
  url?: string;
  minConfidence?: string;
  mismatchSeconds?: string;
  minMismatchWindows?: string;
  cooldownSeconds?: string;
  noticeSeconds?: string;
  minJointFraction?: string;
  staleSeconds?: string;
}

// A number from the environment, or the default when missing or out of range.
function num(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function readMonitorConfig(env: MonitorEnv): MonitorConfig {
  return {
    enabled: env.enabled === 'true',
    simulated: !env.production && env.simulated === 'true',
    feedUrl: env.url && isLoopbackUrl(env.url) ? env.url.replace(/\/+$/, '') : DEFAULT_FEED_URL,
    minConfidence: num(env.minConfidence, 0.8, 0.2, 1),
    mismatchMs: num(env.mismatchSeconds, 5, 1, 60) * 1000,
    minMismatchWindows: Math.round(num(env.minMismatchWindows, 3, 1, 20)),
    cooldownMs: num(env.cooldownSeconds, 20, 5, 600) * 1000,
    noticeMs: num(env.noticeSeconds, 10, 3, 60) * 1000,
    minJointFraction: num(env.minJointFraction, 0.8, 0.1, 1),
    staleMs: num(env.staleSeconds, 3, 1, 30) * 1000,
  };
}
