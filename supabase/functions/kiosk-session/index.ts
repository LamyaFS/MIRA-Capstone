// MIRA Edge Function: kiosk-session
// Trusted exercise/session progress for the MIRA kiosk
// (public.kiosk_update_session, service_role only).
//
// Input (JSON), nothing else accepted:
//   { action, session_id, sequence_number?, sets_completed?, repetitions_completed? }
//   action: start_exercise | complete_exercise | skip_exercise | complete_session | end_session
// The device is ALWAYS derived from the verified caller (a kiosk account). The
// session must be bound to that device; exercises are addressed by their
// sequence number within it. No scores, feedback, device, patient or therapist
// values are accepted.
// Responses:
//   200 { ok: true, already, status, ... }        (already = idempotent retry)
//   400 invalid request / progress
//   403 not a kiosk / no device / device disabled
//   404 session or exercise not available
//   409 session not active / out of order / exercises remaining / invalid transition

import {
  corsHeaders,
  errorResponse,
  jsonResponse,
  logEvent,
  readJsonBody,
  RequestError,
} from "../_shared/http.ts";
import { parseRpcResult } from "../_shared/rpc.ts";
import { createAdminClient, getBearerToken, getCallerUser } from "../_shared/supabase.ts";
import { validateKioskRequest } from "./validate.ts";

const ALLOWED_KEYS = [
  "action",
  "session_id",
  "sequence_number",
  "sets_completed",
  "repetitions_completed",
] as const;

const GENERIC_ERROR = "MIRA could not update the session. Please try again.";

const CODE_RESPONSES: Record<string, { status: number; message: string }> = {
  not_kiosk: { status: 403, message: "This account cannot run MIRA sessions." },
  no_device: { status: 403, message: "This kiosk is not registered as a MIRA device." },
  device_inactive: { status: 403, message: "This MIRA device is disabled." },
  invalid_request: { status: 400, message: "Invalid request." },
  invalid_progress: { status: 400, message: "The recorded progress is not valid for this exercise." },
  session_not_available: { status: 404, message: "This session is not available on this MIRA device." },
  exercise_not_found: { status: 404, message: "This exercise is not part of the session." },
  session_not_active: { status: 409, message: "This session is no longer active." },
  out_of_order: { status: 409, message: "Please continue with the current exercise." },
  invalid_transition: { status: 409, message: "This exercise can no longer be changed." },
  exercises_remaining: { status: 409, message: "Some exercises are not finished yet." },
};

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

    const body = await readJsonBody(req, ALLOWED_KEYS);
    const validation = validateKioskRequest(body);
    if (!validation.ok) {
      const mapped = CODE_RESPONSES[validation.code];
      return jsonResponse(mapped.status, { error: mapped.message, code: validation.code, correlation_id: correlationId });
    }
    const { action, sessionId, sequenceNumber, setsCompleted, repetitionsCompleted } = validation.request;

    const { data, error } = await admin.rpc("kiosk_update_session", {
      p_caller_profile_id: caller.id,
      p_action: action,
      p_session_id: sessionId,
      p_sequence_number: sequenceNumber,
      p_sets_completed: setsCompleted,
      p_repetitions_completed: repetitionsCompleted,
    });
    if (error) {
      logEvent("error", correlationId, "kiosk_session", { action, code: error.code ?? null });
      return errorResponse(500, GENERIC_ERROR, correlationId);
    }

    const result = parseRpcResult(data);
    if (!result) {
      logEvent("error", correlationId, "kiosk_session_unexpected_result", { action });
      return errorResponse(500, GENERIC_ERROR, correlationId);
    }
    if (!result.ok) {
      const mapped = CODE_RESPONSES[result.code] ?? { status: 400, message: GENERIC_ERROR };
      return jsonResponse(mapped.status, { error: mapped.message, code: result.code, correlation_id: correlationId });
    }

    logEvent("info", correlationId, "kiosk_session", { action, already: result.already === true });
    const { ok: _ok, ...payload } = result;
    return jsonResponse(200, { ok: true, ...payload, correlation_id: correlationId });
  } catch (err) {
    if (err instanceof RequestError) return errorResponse(err.status, err.message, correlationId);
    logEvent("error", correlationId, "unexpected", { name: (err as Error)?.name ?? "unknown" });
    return errorResponse(500, GENERIC_ERROR, correlationId);
  }
});
