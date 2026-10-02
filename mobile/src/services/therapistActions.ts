// Therapist actions through trusted Edge Functions:
//   create-patient       (Phase 1D)
//   manage-prescription  (create / replace / deactivate)
//   remove-patient       (end the caller's own relationship; nothing deleted)
// The client never sends role, therapist_id, patient_code or onboarding state,
// and never writes assignments or relationships directly.

import { asArray, asRecord, reqNumber, reqString } from '@/lib/parse';
import { supabase } from '@/lib/supabase';
import type {
  ActionResult,
  CreatePatientRequest,
  CreatePatientResponse,
  CreatePrescriptionRequest,
  ExerciseOption,
  PrescriptionValues,
  RemovePatientRequest,
  RemovePatientResponse,
} from '@/types/actions';

import { invokeEdgeFunction } from './edge';
import { run } from './shared';

// Must match the manage-prescription / SQL limits.
export const PRESCRIPTION_LIMITS = { maxSets: 20, maxRepetitions: 100, maxFrequency: 100, maxInstructions: 1000 };

export function validatePrescription(values: PrescriptionValues): string | null {
  const { sets, repetitions, frequency, instructions } = values;
  if (!Number.isInteger(sets) || sets < 1 || sets > PRESCRIPTION_LIMITS.maxSets) {
    return `Sets must be a whole number between 1 and ${PRESCRIPTION_LIMITS.maxSets}.`;
  }
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > PRESCRIPTION_LIMITS.maxRepetitions) {
    return `Repetitions must be a whole number between 1 and ${PRESCRIPTION_LIMITS.maxRepetitions}.`;
  }
  if (!frequency.trim() || frequency.trim().length > PRESCRIPTION_LIMITS.maxFrequency) {
    return 'Please enter a frequency.';
  }
  if (instructions && instructions.length > PRESCRIPTION_LIMITS.maxInstructions) {
    return `Instructions can be at most ${PRESCRIPTION_LIMITS.maxInstructions} characters.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Exercise library (read via RLS: authenticated users see active exercises)
// ---------------------------------------------------------------------------

export function fetchActiveExercises(): Promise<ExerciseOption[]> {
  return run(async () => {
    const { data, error } = await supabase
      .from('exercises')
      .select('id, code, name, description, default_sets, default_repetitions')
      .eq('is_active', true)
      .order('code', { ascending: true });
    if (error) throw error;
    return asArray(data).map((row) => {
      const record = asRecord(row);
      return {
        id: reqString(record, 'id'),
        code: reqString(record, 'code'),
        name: reqString(record, 'name'),
        description: reqString(record, 'description'),
        defaultSets: reqNumber(record, 'default_sets'),
        defaultRepetitions: reqNumber(record, 'default_repetitions'),
      };
    });
  });
}

// ---------------------------------------------------------------------------
// create-patient
// ---------------------------------------------------------------------------

function parseCreatePatient(data: unknown): CreatePatientResponse {
  const record = asRecord(data);
  return {
    patientCode: reqString(record, 'patient_code'),
    temporaryPassword: reqString(record, 'temporary_password'),
    temporaryPasswordValidHours: reqNumber(record, 'temporary_password_valid_hours'),
    verificationEmailSent: record.verification_email_sent === true,
  };
}

export function createPatient(input: CreatePatientRequest): Promise<ActionResult<CreatePatientResponse>> {
  return invokeEdgeFunction(
    'create-patient',
    { full_name: input.fullName.trim(), email: input.email.trim().toLowerCase(), condition_type: input.conditionType },
    parseCreatePatient,
  );
}

// ---------------------------------------------------------------------------
// manage-prescription
// ---------------------------------------------------------------------------

const parseOk = (): true => true;

function valuesBody(values: PrescriptionValues) {
  return {
    sets: values.sets,
    repetitions: values.repetitions,
    frequency: values.frequency.trim(),
    instructions: values.instructions?.trim() ? values.instructions.trim() : null,
  };
}

export function createPrescription(input: CreatePrescriptionRequest): Promise<ActionResult<true>> {
  return invokeEdgeFunction(
    'manage-prescription',
    { action: 'create', patient_id: input.patientId, exercise_id: input.exerciseId, ...valuesBody(input) },
    parseOk,
  );
}

// History-preserving: the backend deactivates the old row and creates a new one.
export function replacePrescription(assignmentId: string, values: PrescriptionValues): Promise<ActionResult<true>> {
  return invokeEdgeFunction(
    'manage-prescription',
    { action: 'replace', assignment_id: assignmentId, ...valuesBody(values) },
    parseOk,
  );
}

export function deactivatePrescription(assignmentId: string): Promise<ActionResult<true>> {
  return invokeEdgeFunction('manage-prescription', { action: 'deactivate', assignment_id: assignmentId }, parseOk);
}

// ---------------------------------------------------------------------------
// remove-patient
// ---------------------------------------------------------------------------

function parseRemovePatient(data: unknown): RemovePatientResponse {
  const record = asRecord(data);
  if (typeof record.removed !== 'boolean') throw new Error('Unexpected response');
  return { removed: record.removed };
}

// Ends this therapist's active relationship with the patient. The patient's
// account and history are preserved; a pending/active session blocks removal
// (code "open_session").
export function removePatient(input: RemovePatientRequest): Promise<ActionResult<RemovePatientResponse>> {
  return invokeEdgeFunction('remove-patient', { patient_id: input.patientId }, parseRemovePatient);
}
