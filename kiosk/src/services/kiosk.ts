// Kiosk backend calls. UI components never call Supabase directly.
// * Identity/role come from Supabase Auth + the database, never from the UI.
// * Pairing goes through the trusted pair-session Edge Function.
// * The active session comes from the auth.uid()-scoped RPC
//   get_my_active_kiosk_session(); the kiosk has no table SELECT access.
// * Exercise/session progress goes through the trusted kiosk-session Edge
//   Function; the kiosk never writes sessions or exercises directly.

import { FunctionsFetchError, FunctionsHttpError } from '@supabase/supabase-js';

import { supabase } from '../lib/supabase';
import type {
  KioskSession,
  KioskSessionExercise,
  PairSessionRequest,
  PairSessionResponse,
  SessionUpdateRequest,
  SessionUpdateResponse,
} from '../types';

const GENERIC = 'Something went wrong. Please try again.';
const OFFLINE = 'MIRA is offline. Check the network connection and try again.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`Invalid ${key}`);
  return value;
}

function num(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid ${key}`);
  return value;
}

const EXERCISE_STATUSES = ['pending', 'active', 'completed', 'skipped'] as const;

function parseExercise(value: unknown): KioskSessionExercise {
  if (!isRecord(value)) throw new Error('Invalid exercise');
  const status = value.status;
  if (typeof status !== 'string' || !(EXERCISE_STATUSES as readonly string[]).includes(status)) {
    throw new Error('Invalid exercise status');
  }
  return {
    sequenceNumber: num(value, 'sequence_number'),
    code: str(value, 'code'),
    name: str(value, 'name'),
    description: str(value, 'description'),
    instructions: str(value, 'instructions'),
    prescribedSets: num(value, 'prescribed_sets'),
    prescribedRepetitions: num(value, 'prescribed_repetitions'),
    prescribedInstructions: typeof value.prescribed_instructions === 'string' ? value.prescribed_instructions : null,
    status: status as KioskSessionExercise['status'],
  };
}

function parseSession(value: unknown): KioskSession | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || value.status !== 'active') throw new Error('Invalid session');
  const exercises = Array.isArray(value.exercises) ? value.exercises.map(parseExercise) : [];
  return {
    sessionId: str(value, 'session_id'),
    status: 'active',
    startedAt: typeof value.started_at === 'string' ? value.started_at : null,
    patientDisplayName: str(value, 'patient_display_name'),
    exercises: exercises.sort((a, b) => a.sequenceNumber - b.sequenceNumber),
  };
}

export async function signIn(email: string, password: string): Promise<string | null> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  return error ? 'Unable to sign in. Check the kiosk credentials and try again.' : null;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}

// Role from the database (reuses the existing onboarding-status RPC).
export async function fetchMyRole(): Promise<string | null> {
  const { data, error } = await supabase.rpc('get_my_onboarding_status');
  if (error) throw error;
  return isRecord(data) && typeof data.role === 'string' ? data.role : null;
}

// The kiosk's own active session (recovery after refresh/restart), or null.
export async function fetchMyActiveSession(): Promise<KioskSession | null> {
  const { data, error } = await supabase.rpc('get_my_active_kiosk_session');
  if (error) throw error;
  return parseSession(data);
}

export async function fetchMyKioskName(userId: string): Promise<string | null> {
  const { data } = await supabase.from('profiles').select('full_name').eq('id', userId).maybeSingle();
  return isRecord(data) && typeof data.full_name === 'string' ? data.full_name : null;
}

type InvokeResult = { ok: true; data: unknown } | { ok: false; message: string; code: string | null };

// Calls a trusted Edge Function with the kiosk's session token. Edge Functions
// return deliberately safe, user-facing messages; anything else is generic.
async function invoke(name: string, body: Record<string, unknown>): Promise<InvokeResult> {
  try {
    const { data, error } = await supabase.functions.invoke(name, { body });
    if (!error) return { ok: true, data };
    if (error instanceof FunctionsHttpError) {
      try {
        const payload: unknown = await error.context.json();
        if (isRecord(payload) && typeof payload.error === 'string') {
          return { ok: false, message: payload.error, code: typeof payload.code === 'string' ? payload.code : null };
        }
      } catch {
        // fall through
      }
      return { ok: false, message: GENERIC, code: null };
    }
    if (error instanceof FunctionsFetchError) return { ok: false, message: OFFLINE, code: null };
    return { ok: false, message: GENERIC, code: null };
  } catch {
    return { ok: false, message: GENERIC, code: null };
  }
}

export async function pairSession(request: PairSessionRequest): Promise<PairSessionResponse> {
  const result = await invoke('pair-session', { code: request.code });
  return result.ok ? { ok: true } : result;
}

function optNum(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// Exercise/session progress through the trusted kiosk-session Edge Function.
export async function updateSession(request: SessionUpdateRequest): Promise<SessionUpdateResponse> {
  const body: Record<string, unknown> = { action: request.action, session_id: request.sessionId };
  if (request.action === 'start_exercise' || request.action === 'skip_exercise' || request.action === 'complete_exercise') {
    body.sequence_number = request.sequenceNumber;
  }
  if (request.action === 'complete_exercise') {
    body.sets_completed = request.setsCompleted;
    body.repetitions_completed = request.repetitionsCompleted;
  }
  const result = await invoke('kiosk-session', body);
  if (!result.ok) return result;
  if (!isRecord(result.data) || typeof result.data.status !== 'string') {
    return { ok: false, message: GENERIC, code: null };
  }
  const data = result.data;
  return {
    ok: true,
    result: {
      status: str(data, 'status'),
      already: data.already === true,
      completedExercises: optNum(data, 'completed_exercises'),
      skippedExercises: optNum(data, 'skipped_exercises'),
      totalExercises: optNum(data, 'total_exercises'),
    },
  };
}
