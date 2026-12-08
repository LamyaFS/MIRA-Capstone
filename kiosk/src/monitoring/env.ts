// Reads the activity monitor configuration from the Vite environment.

import { readMonitorConfig, type MonitorConfig } from './config';

export function monitorConfig(): MonitorConfig {
  return readMonitorConfig({
    production: import.meta.env.PROD,
    enabled: import.meta.env.VITE_MIRA_MONITOR_ENABLED,
    simulated: import.meta.env.VITE_MIRA_MONITOR_SIMULATED,
    repCounting: import.meta.env.VITE_MIRA_REP_COUNTING_ENABLED,
    spokenCount: import.meta.env.VITE_MIRA_REP_SPOKEN_COUNT,
    bouts: import.meta.env.VITE_MIRA_BOUTS_ENABLED,
    debug: import.meta.env.VITE_MIRA_MONITOR_DEBUG,
    jointVisibility: import.meta.env.VITE_MIRA_JOINT_VISIBILITY_ENABLED,
    setVerification: import.meta.env.VITE_MIRA_SET_VERIFICATION_ENABLED,
    verifyAcceptConfidence: import.meta.env.VITE_MIRA_VERIFY_ACCEPT_CONFIDENCE,
    verifyHighConfidence: import.meta.env.VITE_MIRA_VERIFY_HIGH_CONFIDENCE,
    verifyMinMargin: import.meta.env.VITE_MIRA_VERIFY_MIN_MARGIN,
    verifyExtraAttempts: import.meta.env.VITE_MIRA_VERIFY_EXTRA_ATTEMPTS,
    verifyTimeoutSeconds: import.meta.env.VITE_MIRA_VERIFY_TIMEOUT_SECONDS,
    url: import.meta.env.VITE_MIRA_MONITOR_URL,
    minConfidence: import.meta.env.VITE_MIRA_MONITOR_MIN_CONFIDENCE,
    mismatchSeconds: import.meta.env.VITE_MIRA_MONITOR_MISMATCH_SECONDS,
    minMismatchWindows: import.meta.env.VITE_MIRA_MONITOR_MIN_MISMATCH_WINDOWS,
    cooldownSeconds: import.meta.env.VITE_MIRA_MONITOR_COOLDOWN_SECONDS,
    noticeSeconds: import.meta.env.VITE_MIRA_MONITOR_NOTICE_SECONDS,
    minJointFraction: import.meta.env.VITE_MIRA_MONITOR_MIN_JOINT_FRACTION,
    minMotion: import.meta.env.VITE_MIRA_MONITOR_MIN_MOTION,
    staleSeconds: import.meta.env.VITE_MIRA_MONITOR_STALE_SECONDS,
  });
}
