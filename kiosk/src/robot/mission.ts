import { isLoopbackUrl } from '../network/agentSelection.ts';

export const DEFAULT_MISSION_URL = 'http://127.0.0.1:8771';
const TIMEOUT_MS = 4000;

export type MissionState =
  | 'idle'
  | 'starting_robot'
  | 'undocking'
  | 'searching'
  | 'starting_ai'
  | 'session'
  | 'failed'
  | 'stopping_ai'
  | 'returning'
  | 'docking'
  | 'docked'
  | 'return_failed';

const STATES: readonly MissionState[] = [
  'idle',
  'starting_robot',
  'undocking',
  'searching',
  'starting_ai',
  'session',
  'failed',
  'stopping_ai',
  'returning',
  'docking',
  'docked',
  'return_failed',
];

export interface MissionStatus {
  state: MissionState;
  sessionId: string | null;
  error: string | null;
}

export interface MissionConfig {
  enabled: boolean;
  url: string;
}

export type EndReason = 'completed' | 'ended' | 'ended_elsewhere';

export function readMissionConfig(env: { enabled?: string; url?: string }): MissionConfig {
  return {
    enabled: env.enabled === 'true',
    url: env.url && isLoopbackUrl(env.url) ? env.url.replace(/\/+$/, '') : DEFAULT_MISSION_URL,
  };
}

export function parseMissionStatus(value: unknown): MissionStatus | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (typeof r.state !== 'string' || !(STATES as readonly string[]).includes(r.state)) return null;
  return {
    state: r.state as MissionState,
    sessionId: typeof r.sessionId === 'string' ? r.sessionId : null,
    error: typeof r.error === 'string' ? r.error.slice(0, 200) : null,
  };
}

export interface MissionScreen {
  title: string;
  message: string;
  busy: boolean;
  tone?: 'error';
  offerHere: boolean;
}

export function missionScreen(status: MissionStatus | null, sessionId: string): MissionScreen | null {
  if (status === null) return { title: 'MIRA', message: 'Getting ready…', busy: true, offerHere: false };
  if (status.sessionId !== sessionId) {
    return { title: 'MIRA', message: 'Getting ready…', busy: true, offerHere: false };
  }
  switch (status.state) {
    case 'session':
      return null;
    case 'starting_robot':
      return { title: 'MIRA is getting ready', message: 'MIRA will come to you in a moment.', busy: true, offerHere: false };
    case 'undocking':
    case 'searching':
      return {
        title: 'MIRA is coming to you',
        message: 'Please stay where you are and keep your tag with you.',
        busy: true,
        offerHere: false,
      };
    case 'starting_ai':
      return { title: 'MIRA has arrived', message: 'Preparing your session…', busy: true, offerHere: false };
    case 'failed':
      return {
        title: 'MIRA could not come to you',
        message: status.error ? `${status.error}. You can start the session here.` : 'You can start the session here.',
        busy: false,
        tone: 'error',
        offerHere: true,
      };
    default:
      return { title: 'MIRA', message: 'Getting ready…', busy: true, offerHere: false };
  }
}

async function call(
  baseUrl: string,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<MissionStatus | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? { 'X-MIRA-Agent': '1' } : { 'X-MIRA-Agent': '1', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok && response.status !== 409) return null;
    return parseMissionStatus(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const defaultFetch: typeof fetch = (...args) => fetch(...args);

export const missionStatus = (url: string, fetchImpl = defaultFetch) => call(url, 'GET', '/v1/mission', undefined, fetchImpl);

export const startMission = (url: string, sessionId: string, fetchImpl = defaultFetch) =>
  call(url, 'POST', '/v1/mission/start', { sessionId }, fetchImpl);

export const startHere = (url: string, sessionId: string, fetchImpl = defaultFetch) =>
  call(url, 'POST', '/v1/mission/here', { sessionId }, fetchImpl);

export const endMission = (url: string, sessionId: string, reason: EndReason, fetchImpl = defaultFetch) =>
  call(url, 'POST', '/v1/mission/end', { sessionId, reason }, fetchImpl);

export const COMPLETE_LEAVE_DELAY_MS = 20_000;
export const MISSION_POLL_MS = 1_500;
export const SESSION_CHECK_MS = 10_000;
export const AGENT_MISSING_AFTER = 3;
