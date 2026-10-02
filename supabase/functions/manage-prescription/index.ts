// MIRA Edge Function: manage-prescription
// Trusted create / replace / deactivate of therapist exercise prescriptions.
//
// Input (JSON), exactly one of:
//   { action: "create", patient_id, exercise_id, sets, repetitions, frequency, instructions? }
//   { action: "replace", assignment_id, sets, repetitions, frequency, instructions? }
//   { action: "deactivate", assignment_id }
// The therapist is ALWAYS derived from the authenticated caller; the client can
// never choose therapist_id. The SQL functions (service_role only) re-validate
// everything and run each operation in one transaction.

import {
  corsHeaders,
  errorResponse,
  jsonResponse,
  logEvent,
  readJsonBody,
  RequestError,
} from "../_shared/http.ts";
import { isUuid, parseRpcResult } from "../_shared/rpc.ts";
import { createAdminClient, getBearerToken, getCallerUser } from "../_shared/supabase.ts";

const ACTION_KEYS = {
  create: ["action", "patient_id", "exercise_id", "sets", "repetitions", "frequency", "instructions"],
  replace: ["action", "assignment_id", "sets", "repetitions", "frequency", "instructions"],
  deactivate: ["action", "assignment_id"],
} as const;
type Action = keyof typeof ACTION_KEYS;
const ALL_KEYS = [...new Set(Object.values(ACTION_KEYS).flat())];

const GENERIC_ERROR = "Unable to update the prescription. Please try again.";

// Safe, user-facing messages for the SQL result codes.
const CODE_RESPONSES: Record<string, { status: number; message: string }> = {
  not_therapist: { status: 403, message: "Only therapists can manage prescriptions." },
  not_linked: { status: 403, message: "This patient is not currently assigned to you." },
  not_owner: { status: 403, message: "You can only change prescriptions you created." },
  not_found: { status: 404, message: "This prescription could not be found." },
  exercise_unavailable: { status: 400, message: "This exercise is not available." },
  duplicate_active: { status: 409, message: "This patient already has an active prescription for this exercise from you." },
  already_inactive: { status: 409, message: "This prescription is no longer active." },
  no_change: { status: 409, message: "The prescription has not changed." },
  invalid_sets: { status: 400, message: "Sets must be a whole number between 1 and 20." },
  invalid_repetitions: { status: 400, message: "Repetitions must be a whole number between 1 and 100." },
  invalid_frequency: { status: 400, message: "Please enter a frequency (up to 100 characters)." },
  invalid_instructions: { status: 400, message: "Instructions can be at most 1000 characters." },
};

function requireInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new RequestError(400, `${field} must be a whole number.`);
  }
  return value;
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestError(400, `Please enter ${field}.`);
  }
  return value;
}

function optionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new RequestError(400, "Instructions must be text.");
  return value.trim() === "" ? null : value;
}

function requireId(value: unknown): string {
  if (!isUuid(value)) throw new RequestError(400, "Invalid request.");
  return value;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const correlationId = crypto.randomUUID();

  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return errorResponse(405, "Method not allowed.", correlationId);

  try {
    const token = getBearerToken(req);
    if (!token) return errorResponse(401, "Authentication required.", correlationId);

    const admin = createAdminClient();
    const caller = await getCallerUser(admin, token);
    if (!caller) return errorResponse(401, "Authentication required.", correlationId);

    const body = await readJsonBody(req, ALL_KEYS);
    const action = body.action;
    if (action !== "create" && action !== "replace" && action !== "deactivate") {
      throw new RequestError(400, "Unsupported action.");
    }
    const allowed: readonly string[] = ACTION_KEYS[action as Action];
    if (Object.keys(body).some((key) => !allowed.includes(key))) {
      throw new RequestError(400, "Request contains unsupported fields.");
    }

    let rpc;
    if (action === "create") {
      rpc = await admin.rpc("create_prescription", {
        p_caller_profile_id: caller.id,
        p_patient_id: requireId(body.patient_id),
        p_exercise_id: requireId(body.exercise_id),
        p_sets: requireInt(body.sets, "Sets"),
        p_repetitions: requireInt(body.repetitions, "Repetitions"),
        p_frequency: requireText(body.frequency, "a frequency"),
        p_instructions: optionalText(body.instructions),
      });
    } else if (action === "replace") {
      rpc = await admin.rpc("replace_prescription", {
        p_caller_profile_id: caller.id,
        p_assignment_id: requireId(body.assignment_id),
        p_sets: requireInt(body.sets, "Sets"),
        p_repetitions: requireInt(body.repetitions, "Repetitions"),
        p_frequency: requireText(body.frequency, "a frequency"),
        p_instructions: optionalText(body.instructions),
      });
    } else {
      rpc = await admin.rpc("deactivate_prescription", {
        p_caller_profile_id: caller.id,
        p_assignment_id: requireId(body.assignment_id),
      });
    }

    if (rpc.error) {
      logEvent("error", correlationId, `prescription_${action}`, { code: rpc.error.code ?? null });
      return errorResponse(500, GENERIC_ERROR, correlationId);
    }

    const result = parseRpcResult(rpc.data);
    if (!result) {
      logEvent("error", correlationId, `prescription_${action}_unexpected_result`);
      return errorResponse(500, GENERIC_ERROR, correlationId);
    }
    if (!result.ok) {
      const mapped = CODE_RESPONSES[result.code] ?? { status: 400, message: GENERIC_ERROR };
      return errorResponse(mapped.status, mapped.message, correlationId);
    }

    logEvent("info", correlationId, `prescription_${action}_ok`);
    return jsonResponse(200, {
      ok: true,
      action,
      assignment_id: result.assignment_id ?? null,
      correlation_id: correlationId,
    });
  } catch (err) {
    if (err instanceof RequestError) return errorResponse(err.status, err.message, correlationId);
    logEvent("error", correlationId, "unexpected", { name: (err as Error)?.name ?? "unknown" });
    return errorResponse(500, GENERIC_ERROR, correlationId);
  }
});
