// Movement-quality scoring of one set (AI estimate; docs/scoring.md).
// * Asks the local pose service (loopback, read-only GET) to score the set's
//   frames: GET /v1/score/<E1..E5>/<from>/<to>, in SERVICE seconds. The kiosk
//   converts its own set start/end with the service time from /v1/health.
// * Never throws and never blocks the session: any failure is "unavailable".
// * Nothing here is shown to the patient. The result is saved for the
//   therapist through kiosk-session (record_set_score), by the SessionRunner.

import { EXERCISE_CODES, type ExerciseCode } from './types.ts';

export const NOT_SCORED_REASONS = [
  'too_short',
  'too_long',
  'not_visible',
  'two_people',
  'different_exercise',
  'unavailable',
] as const;
export type NotScoredReason = (typeof NOT_SCORED_REASONS)[number];

export type SetScoreResult =
  | { scored: true; po: number; cf: number; ts: number; chunks: number; longSet: boolean; modelSha256: string }
  | { scored: false; reason: NotScoredReason };

const UNAVAILABLE: SetScoreResult = { scored: false, reason: 'unavailable' };
const HEALTH_TIMEOUT_MS = 3000;
const SCORE_TIMEOUT_MS = 20000; // scoring takes about 0.5 s per set on the laptop CPU
const BUSY_RETRY_MS = 1500;

const isNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

// Strict: anything unexpected is "unavailable".
export function parseScoreResult(value: unknown): SetScoreResult {
  if (typeof value !== 'object' || value === null) return UNAVAILABLE;
  const r = value as Record<string, unknown>;
  if (r.scored === true) {
    const ok = isNum(r.po, 0, 15) && isNum(r.cf, 0, 35) && isNum(r.chunks, 1, 10) && Number.isInteger(r.chunks)
      && typeof r.modelSha256 === 'string' && /^[0-9a-f]{64}$/.test(r.modelSha256);
    if (!ok) return UNAVAILABLE;
    const po = r.po as number;
    const cf = r.cf as number;
    return {
      scored: true,
      po,
      cf,
      ts: Math.round((po + cf) * 10) / 10,
      chunks: r.chunks as number,
      longSet: r.longSet === true,
      modelSha256: r.modelSha256 as string,
    };
  }
  if (r.scored === false && (NOT_SCORED_REASONS as readonly string[]).includes(r.reason as string)) {
    return { scored: false, reason: r.reason as NotScoredReason };
  }
  return UNAVAILABLE;
}

// Kiosk wall-clock milliseconds -> service seconds ("123.456").
export function toServiceSeconds(kioskMs: number, offsetSeconds: number): string {
  return Math.max(0, kioskMs / 1000 + offsetSeconds).toFixed(3);
}

async function getJson(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'X-MIRA-Agent': '1' }, // required by the service (CSRF guard)
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function scoreSet(
  baseUrl: string,
  exercise: { code: string },
  setStartMs: number,
  setEndMs: number,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  now: () => number = () => Date.now(),
): Promise<SetScoreResult> {
  const { code } = exercise;
  if (!(EXERCISE_CODES as readonly string[]).includes(code) || !(setEndMs > setStartMs)) return UNAVAILABLE;
  const base = baseUrl.replace(/\/+$/, '');
  try {
    const askedAt = now();
    const health = await getJson(fetchImpl, `${base}/v1/health`, HEALTH_TIMEOUT_MS);
    const frameTime = (health.body as Record<string, unknown> | null)?.frameTime;
    if (health.status !== 200 || typeof frameTime !== 'number' || !Number.isFinite(frameTime)) return UNAVAILABLE;
    const offset = frameTime - askedAt / 1000; // service seconds - kiosk seconds
    const url = `${base}/v1/score/${code as ExerciseCode}/${toServiceSeconds(setStartMs, offset)}/${toServiceSeconds(setEndMs, offset)}`;
    let result = await getJson(fetchImpl, url, SCORE_TIMEOUT_MS);
    if (result.status === 429) {
      await wait(BUSY_RETRY_MS); // the previous set is still being scored
      result = await getJson(fetchImpl, url, SCORE_TIMEOUT_MS);
    }
    return result.status === 200 ? parseScoreResult(result.body) : UNAVAILABLE;
  } catch {
    return UNAVAILABLE;
  }
}
