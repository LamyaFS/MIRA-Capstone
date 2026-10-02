// Kiosk domain types.

export interface PairSessionRequest {
  code: string; // 6 digits; the device is derived from the signed-in kiosk
}

export type PairSessionResponse = { ok: true } | { ok: false; message: string; code: string | null };

export interface KioskSessionExercise {
  sequenceNumber: number;
  code: string;
  name: string;
  description: string;
  instructions: string;
  prescribedSets: number;
  prescribedRepetitions: number;
  prescribedInstructions: string | null;
  status: 'pending' | 'active' | 'completed' | 'skipped';
}

// What get_my_active_kiosk_session() returns: the kiosk's OWN active session.
export interface KioskSession {
  sessionId: string;
  status: 'active';
  startedAt: string | null;
  patientDisplayName: string;
  exercises: KioskSessionExercise[];
}

export type KioskView =
  | { kind: 'loading' }
  | { kind: 'config-error'; message: string }
  | { kind: 'signed-out' }
  | { kind: 'not-kiosk' }
  | { kind: 'ready' }
  | { kind: 'connected'; session: KioskSession }
  | { kind: 'error'; message: string };
