// Patient actions through trusted Edge Functions. The app never inserts
// rehab_sessions or session_exercises directly.

import { asRecord, reqOneOf, reqString } from '@/lib/parse';
import type {
  ActionResult,
  CancelSessionRequest,
  CancelSessionResponse,
  CreatePairingRequest,
  CreatePairingResponse,
  StartSessionResponse,
} from '@/types/actions';

import { invokeEdgeFunction } from './edge';

function parseStartSession(data: unknown): StartSessionResponse {
  const record = asRecord(data);
  return {
    created: record.created === true,
    sessionId: reqString(record, 'session_id'),
    status: reqOneOf(record, 'status', ['pending', 'active'] as const),
    exerciseCount: typeof record.exercise_count === 'number' ? record.exercise_count : null,
  };
}

function parseCancelSession(data: unknown): CancelSessionResponse {
  const record = asRecord(data);
  return {
    cancelled: record.cancelled === true,
    sessionId: reqString(record, 'session_id'),
    status: reqOneOf(record, 'status', ['cancelled'] as const),
    reason: record.reason === 'already_cancelled' ? 'already_cancelled' : null,
  };
}

function parseCreatePairing(data: unknown): CreatePairingResponse {
  const record = asRecord(data);
  const code = reqString(record, 'code');
  if (!/^d{6}$/.test(code)) throw new Error('Invalid pairing code');
  return {
    code,
    expiresInSeconds: typeof record.expires_in_seconds === 'number' ? record.expires_in_seconds : 300,
  };
}

// Generates a fresh short-lived code for the patient's own pending, unbound
// session. Any previous code for the session stops working.
export function createSessionPairing(request: CreatePairingRequest): Promise<ActionResult<CreatePairingResponse>> {
  return invokeEdgeFunction('create-session-pairing', { session_id: request.sessionId }, parseCreatePairing);
}

// Cancels the patient's own session while it is pending and not device-bound.
// Unsafe states (active, completed, device-bound) and unknown/foreign sessions
// are rejected by the backend with a safe message.
export function cancelSession(request: CancelSessionRequest): Promise<ActionResult<CancelSessionResponse>> {
  return invokeEdgeFunction('cancel-session', { session_id: request.sessionId }, parseCancelSession);
}

// Creates a PENDING session from the patient's valid active assignments, or
// returns the patient's existing open session (created = false).
export function startSession(): Promise<ActionResult<StartSessionResponse>> {
  return invokeEdgeFunction('start-session', {}, parseStartSession);
}
