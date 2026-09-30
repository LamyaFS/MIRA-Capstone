// Patient data access. All reads run as the signed-in patient and are limited
// by Row Level Security (onboarding-gated, own rows only, active assignments
// only). Only patient-safe columns are selected: never therapist_notes,
// device_id, assignment_id on session exercises, created_by_therapist_id or
// onboarding security fields.

import { toAppError } from '@/lib/errors';
import {
  asArray,
  asOptionalEmbedded,
  asRecord,
  optString,
  reqNumber,
  reqOneOf,
  reqString,
} from '@/lib/parse';
import { supabase } from '@/lib/supabase';
import type {
  ActiveTherapist,
  Assignment,
  ConditionType,
  Exercise,
  Feedback,
  PatientProfile,
  RehabSession,
  Score,
  SessionExercise,
} from '@/types/patient';

const CONDITIONS: readonly ConditionType[] = ['lower_back_pain', 'stroke', 'parkinsons'];
const SESSION_STATUSES = ['pending', 'active', 'completed', 'cancelled'] as const;
const EXERCISE_STATUSES = ['pending', 'active', 'completed', 'skipped'] as const;
const SEVERITIES = ['positive', 'info', 'warning'] as const;

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

function parseExercise(value: unknown): Exercise | null {
  const record = asOptionalEmbedded(value);
  if (!record) return null;
  return {
    code: reqString(record, 'code'),
    name: reqString(record, 'name'),
    description: reqString(record, 'description'),
    instructions: reqString(record, 'instructions'),
    category: reqString(record, 'category'),
  };
}

function parseAssignment(value: unknown): Assignment {
  const record = asRecord(value);
  return {
    id: reqString(record, 'id'),
    sets: reqNumber(record, 'sets'),
    repetitions: reqNumber(record, 'repetitions'),
    frequency: reqString(record, 'frequency'),
    therapistInstructions: optString(record, 'instructions'),
    assignedAt: reqString(record, 'assigned_at'),
    exercise: parseExercise(record.exercise),
  };
}

function parseScore(value: unknown): Score | null {
  const record = asOptionalEmbedded(value);
  if (!record) return null;
  return {
    poScore: reqNumber(record, 'po_score'),
    cfScore: reqNumber(record, 'cf_score'),
    totalScore: reqNumber(record, 'total_score'),
    createdAt: reqString(record, 'created_at'),
  };
}

function parseFeedback(value: unknown): Feedback {
  const record = asRecord(value);
  return {
    id: reqString(record, 'id'),
    severity: reqOneOf(record, 'severity', SEVERITIES),
    message: reqString(record, 'message'),
    createdAt: reqString(record, 'created_at'),
  };
}

function parseSessionExercise(value: unknown): SessionExercise {
  const record = asRecord(value);
  const exercise = asOptionalEmbedded(record.exercise);
  return {
    id: reqString(record, 'id'),
    sequenceNumber: reqNumber(record, 'sequence_number'),
    exerciseName: exercise ? optString(exercise, 'name') : null,
    exerciseCode: exercise ? optString(exercise, 'code') : null,
    prescribedSets: reqNumber(record, 'prescribed_sets'),
    prescribedRepetitions: reqNumber(record, 'prescribed_repetitions'),
    prescribedInstructions: optString(record, 'prescribed_instructions'),
    setsCompleted: reqNumber(record, 'sets_completed'),
    repetitionsCompleted: reqNumber(record, 'repetitions_completed'),
    status: reqOneOf(record, 'status', EXERCISE_STATUSES),
    startedAt: optString(record, 'started_at'),
    completedAt: optString(record, 'completed_at'),
    score: parseScore(record.score),
    feedback: asArray(record.feedback)
      .map(parseFeedback)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  };
}

function parseSession(value: unknown): RehabSession {
  const record = asRecord(value);
  return {
    id: reqString(record, 'id'),
    status: reqOneOf(record, 'status', SESSION_STATUSES),
    createdAt: reqString(record, 'created_at'),
    startedAt: optString(record, 'started_at'),
    completedAt: optString(record, 'completed_at'),
    exercises: asArray(record.session_exercises)
      .map(parseSessionExercise)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber),
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const ASSIGNMENT_COLUMNS =
  'id, sets, repetitions, frequency, instructions, assigned_at, ' +
  'exercise:exercises(code, name, description, instructions, category)';

const SESSION_COLUMNS =
  'id, status, created_at, started_at, completed_at, ' +
  'session_exercises(id, sequence_number, prescribed_sets, prescribed_repetitions, ' +
  'prescribed_instructions, sets_completed, repetitions_completed, status, started_at, completed_at, ' +
  'exercise:exercises(name, code), ' +
  'score:scores(po_score, cf_score, total_score, created_at), ' +
  'feedback(id, severity, message, created_at))';

async function run<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw toAppError(error);
  }
}

export function fetchPatientProfile(userId: string): Promise<PatientProfile> {
  return run(async () => {
    const [profileResult, patientResult] = await Promise.all([
      supabase.from('profiles').select('full_name, avatar_url').eq('id', userId).single(),
      supabase.from('patients').select('patient_code, condition_type').eq('profile_id', userId).single(),
    ]);
    if (profileResult.error) throw profileResult.error;
    if (patientResult.error) throw patientResult.error;

    const profile = asRecord(profileResult.data);
    const patient = asRecord(patientResult.data);
    return {
      fullName: reqString(profile, 'full_name'),
      avatarUrl: optString(profile, 'avatar_url'),
      patientCode: reqString(patient, 'patient_code'),
      conditionType: reqOneOf(patient, 'condition_type', CONDITIONS),
    };
  });
}

// Patient-safe RPC: only currently active therapists, id + name.
export function fetchActiveTherapists(): Promise<ActiveTherapist[]> {
  return run(async () => {
    const { data, error } = await supabase.rpc('get_my_active_therapists');
    if (error) throw error;
    return asArray(data).map((row) => {
      const record = asRecord(row);
      return { id: reqString(record, 'therapist_id'), fullName: reqString(record, 'full_name') };
    });
  });
}

export function fetchActiveAssignments(): Promise<Assignment[]> {
  return run(async () => {
    const { data, error } = await supabase
      .from('assignments')
      .select(ASSIGNMENT_COLUMNS)
      .eq('is_active', true)
      .order('assigned_at', { ascending: true });
    if (error) throw error;
    return asArray(data).map(parseAssignment);
  });
}

export function fetchAssignment(assignmentId: string): Promise<Assignment | null> {
  return run(async () => {
    const { data, error } = await supabase
      .from('assignments')
      .select(ASSIGNMENT_COLUMNS)
      .eq('id', assignmentId)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw error;
    return data ? parseAssignment(data) : null;
  });
}

export function fetchSessions(limit = 50): Promise<RehabSession[]> {
  return run(async () => {
    const { data, error } = await supabase
      .from('rehab_sessions')
      .select(SESSION_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return asArray(data).map(parseSession);
  });
}

export function fetchSession(sessionId: string): Promise<RehabSession | null> {
  return run(async () => {
    const { data, error } = await supabase
      .from('rehab_sessions')
      .select(SESSION_COLUMNS)
      .eq('id', sessionId)
      .maybeSingle();
    if (error) throw error;
    return data ? parseSession(data) : null;
  });
}

// Profile edits are limited to full_name by column grants + RLS (own row only).
export function updateMyFullName(userId: string, fullName: string): Promise<void> {
  return run(async () => {
    const { error } = await supabase.from('profiles').update({ full_name: fullName }).eq('id', userId);
    if (error) throw error;
  });
}
