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

export function validateKioskRequest(body: Record<string, unknown>): ValidationResult {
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
