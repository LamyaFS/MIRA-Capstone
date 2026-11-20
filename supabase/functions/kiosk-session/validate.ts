// Pure request validation for kiosk-session (no Deno or Supabase imports, so it
// can be unit-tested with Node: see validate.test.ts). The database function
// kiosk_update_session re-validates everything against the stored session.

export const ACTIONS = [
  "start_exercise",
  "complete_exercise",
  "skip_exercise",
  "complete_session",
  "end_session",
] as const;
export type KioskAction = (typeof ACTIONS)[number];

const EXERCISE_ACTIONS: ReadonlySet<string> = new Set(["start_exercise", "complete_exercise", "skip_exercise"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_COUNT = 10000;

export interface KioskRequest {
  action: KioskAction;
  sessionId: string;
  sequenceNumber: number | null;
  setsCompleted: number | null;
  repetitionsCompleted: number | null;
}

// Starts (or returns) today's session on this robot for its linked patient
// (public.start_linked_session). Takes no other fields: the robot is the caller.
export const START_LINKED_SESSION = "start_linked_session";

export type ValidationResult =
  | { ok: true; request: KioskRequest }
  | { ok: true; request: { action: typeof START_LINKED_SESSION } }
  | { ok: false; code: "invalid_request" | "invalid_progress" };

function optionalCount(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_COUNT) return undefined;
  return value;
}

// The fields of the session actions (record_set_score has its own list).
export const SESSION_KEYS = ["action", "session_id", "sequence_number", "sets_completed", "repetitions_completed"] as const;

export function validateKioskRequest(body: Record<string, unknown>): ValidationResult {
  if (Object.keys(body).some((key) => !(SESSION_KEYS as readonly string[]).includes(key))) {
    return { ok: false, code: "invalid_request" };
  }
  const action = typeof body.action === "string" ? body.action : "";
  if (action === START_LINKED_SESSION) {
    return Object.keys(body).length === 1
      ? { ok: true, request: { action: START_LINKED_SESSION } }
      : { ok: false, code: "invalid_request" };
  }
  if (!(ACTIONS as readonly string[]).includes(action)) return { ok: false, code: "invalid_request" };
  if (typeof body.session_id !== "string" || !UUID_PATTERN.test(body.session_id)) {
    return { ok: false, code: "invalid_request" };
  }

  const sequenceNumber = optionalCount(body.sequence_number);
  const setsCompleted = optionalCount(body.sets_completed);
  const repetitionsCompleted = optionalCount(body.repetitions_completed);
  if (sequenceNumber === undefined || setsCompleted === undefined || repetitionsCompleted === undefined) {
    return { ok: false, code: "invalid_request" };
  }

  if (EXERCISE_ACTIONS.has(action) && (sequenceNumber === null || sequenceNumber < 1)) {
    return { ok: false, code: "invalid_request" };
  }

  if (action === "complete_exercise") {
    // Completing needs real progress: at least one set. An exercise with no
    // completed set is skipped instead (also enforced by the database).
    if (setsCompleted === null || repetitionsCompleted === null || setsCompleted < 1) {
      return { ok: false, code: "invalid_progress" };
    }
  } else if (setsCompleted !== null || repetitionsCompleted !== null) {
    return { ok: false, code: "invalid_request" };
  }

  return {
    ok: true,
    request: { action: action as KioskAction, sessionId: body.session_id, sequenceNumber, setsCompleted, repetitionsCompleted },
  };
}

// ---------------------------------------------------------------- record_set_score
// One movement-quality result per set (AI estimate) for the robot's OWN session
// (public.kiosk_record_set_score re-checks everything). TS is computed by the
// database (PO + CF) and is never accepted from the robot.
export const RECORD_SET_SCORE = "record_set_score";
export const NOT_SCORED_REASONS = [
  "too_short",
  "too_long",
  "not_visible",
  "two_people",
  "different_exercise",
  "unavailable",
] as const;
export const SET_SCORE_KEYS = [
  "action", "session_id", "sequence_number", "set_number", "scored",
  "po", "cf", "chunks", "long_set", "model_sha256", "reason",
] as const;

export interface SetScoreRequest {
  action: typeof RECORD_SET_SCORE;
  sessionId: string;
  sequenceNumber: number;
  setNumber: number;
  scored: boolean;
  po: number | null;
  cf: number | null;
  chunks: number | null;
  longSet: boolean;
  modelSha256: string | null;
  reason: string | null;
}

const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const isInt = (v: unknown, min: number, max: number): v is number => inRange(v, min, max) && Number.isInteger(v);

export function validateSetScoreRequest(
  body: Record<string, unknown>,
): { ok: true; request: SetScoreRequest } | { ok: false; code: "invalid_request" | "invalid_score" } {
  if (body.action !== RECORD_SET_SCORE) return { ok: false, code: "invalid_request" };
  if (Object.keys(body).some((key) => !(SET_SCORE_KEYS as readonly string[]).includes(key))) {
    return { ok: false, code: "invalid_request" };
  }
  if (typeof body.session_id !== "string" || !UUID_PATTERN.test(body.session_id)) return { ok: false, code: "invalid_request" };
  if (!isInt(body.sequence_number, 1, 1000) || !isInt(body.set_number, 1, 20) || typeof body.scored !== "boolean") {
    return { ok: false, code: "invalid_request" };
  }
  const base = { action: RECORD_SET_SCORE, sessionId: body.session_id, sequenceNumber: body.sequence_number, setNumber: body.set_number } as const;
  if (body.scored) {
    const sha = body.model_sha256;
    if (!inRange(body.po, 0, 15) || !inRange(body.cf, 0, 35) || !isInt(body.chunks, 1, 10)
      || typeof sha !== "string" || !/^[0-9a-f]{64}$/.test(sha)
      || (body.long_set !== undefined && typeof body.long_set !== "boolean")
      || (body.reason !== undefined && body.reason !== null)) {
      return { ok: false, code: "invalid_score" };
    }
    return {
      ok: true,
      request: { ...base, scored: true, po: body.po, cf: body.cf, chunks: body.chunks, longSet: body.long_set === true, modelSha256: sha, reason: null },
    };
  }
  const reason = body.reason;
  const nothingElse = ["po", "cf", "chunks", "model_sha256"].every((k) => body[k] === undefined || body[k] === null)
    && (body.long_set === undefined || body.long_set === false);
  if (typeof reason !== "string" || !(NOT_SCORED_REASONS as readonly string[]).includes(reason) || !nothingElse) {
    return { ok: false, code: "invalid_score" };
  }
  return { ok: true, request: { ...base, scored: false, po: null, cf: null, chunks: null, longSet: false, modelSha256: null, reason } };
}
