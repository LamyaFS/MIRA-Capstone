// MIRA Edge Function: start-session
// Trusted creation of a PENDING rehabilitation session for the authenticated,
// fully onboarded patient (public.start_patient_session, service_role only).
//
// Input: empty JSON object {}. The patient is always derived from the caller.
// Responses:
//   200 { created: true,  session_id, status: "pending", exercise_count }
//   200 { created: false, reason: "existing_open_session", session_id, status }
//   409 { error, code: "no_assignments" }   no valid active assignments
// The session is NOT activated: device pairing / kiosk integration is deferred.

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

const GENERIC_ERROR = "Unable to prepare your session. Please try again.";

const CODE_RESPONSES: Record<string, { status: number; message: string }> = {
  not_patient: { status: 403, message: "Only patients can start a session." },
  not_onboarded: { status: 403, message: "Please finish setting up your account first." },
  no_assignments: { status: 409, message: "No active exercises are currently assigned." },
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

    // No client input is accepted: an empty body or {} only.
    if (req.headers.get("content-length") !== "0" && (await req.clone().text()).trim() !== "") {
      await readJsonBody(req, []);
    }

    const { data, error } = await admin.rpc("start_patient_session", { p_caller_profile_id: caller.id });
    if (error) {
      logEvent("error", correlationId, "start_session", { code: error.code ?? null });
      return errorResponse(500, GENERIC_ERROR, correlationId);
    }

    const result = parseRpcResult(data);
    if (!result) {
      logEvent("error", correlationId, "start_session_unexpected_result");
      return errorResponse(500, GENERIC_ERROR, correlationId);
    }
    if (!result.ok) {
      const mapped = CODE_RESPONSES[result.code] ?? { status: 400, message: GENERIC_ERROR };
      return jsonResponse(mapped.status, { error: mapped.message, code: result.code, correlation_id: correlationId });
    }

    logEvent("info", correlationId, result.created === true ? "session_created" : "session_reused");
    return jsonResponse(200, {
      created: result.created === true,
      reason: typeof result.reason === "string" ? result.reason : null,
      session_id: result.session_id,
      status: result.status,
      exercise_count: typeof result.exercise_count === "number" ? result.exercise_count : null,
      correlation_id: correlationId,
    });
  } catch (err) {
    if (err instanceof RequestError) return errorResponse(err.status, err.message, correlationId);
    logEvent("error", correlationId, "unexpected", { name: (err as Error)?.name ?? "unknown" });
    return errorResponse(500, GENERIC_ERROR, correlationId);
  }
});
