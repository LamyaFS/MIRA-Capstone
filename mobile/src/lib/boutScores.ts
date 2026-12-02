// AI movement-quality estimates per BOUT of 5 repetitions (therapist app only;
// docs/scoring.md). Within a set, repetitions 1-5 are bout 1, 6-10 bout 2, and
// so on; leftover repetitions are not scored. PO 0-15, CF 0-35, TS = PO + CF
// (0-50), from the KIMORE scoring models on the robot. 5-fold subject-independent
// accuracy on KIMORE: MAE 4.3-5.5 / 50, R2 0.43-0.65. Never shown to patients.

export interface BoutScore {
  sessionExerciseId: string;
  setNumber: number;
  boutNumber: number;
  scored: boolean;
  po: number | null;
  cf: number | null;
  ts: number | null;
  reason: string | null;
  detectedExercise: string | null; // E1-E5, only for "different exercise"
}

export const AI_ESTIMATE = 'AI estimate';
export const BOUT_SCORE_NOTE =
  'AI estimate per 5 repetitions, from KIMORE-trained models (typical error about 5 points out of 50). Not a clinical assessment.';

// MIRA exercise names (public.exercises), for "looked like ..." lines.
export const EXERCISE_NAMES: Record<string, string> = {
  E1: 'Arm Lift',
  E2: 'Lateral Trunk Tilt',
  E3: 'Trunk Rotation',
  E4: 'Pelvic Rotation',
  E5: 'Squat',
};

export const NOT_SCORED_LABELS: Record<string, string> = {
  too_short: 'too short',
  too_long: 'too long',
  not_visible: 'patient not visible enough',
  two_people: 'more than one person in view',
  different_exercise: 'looked like a different exercise',
  unavailable: 'scoring unavailable',
};

const one = (n: number) => n.toFixed(1);

function notScoredText(s: BoutScore): string {
  if (s.reason === 'different_exercise' && s.detectedExercise && EXERCISE_NAMES[s.detectedExercise]) {
    return `looked like ${EXERCISE_NAMES[s.detectedExercise]}`;
  }
  return NOT_SCORED_LABELS[s.reason ?? ''] ?? 'unknown reason';
}

// "Bout 1 (reps 1–5) · PO 12.3 · CF 27.0 · TS 39.3" or "Bout 2 (reps 6–10) · Not scored: looked like Lateral Trunk Tilt"
export function formatBoutScore(s: BoutScore): string {
  const first = (s.boutNumber - 1) * 5 + 1;
  const label = `Bout ${s.boutNumber} (reps ${first}–${first + 4})`;
  if (s.scored && s.po !== null && s.cf !== null && s.ts !== null) {
    return `${label} · PO ${one(s.po)} · CF ${one(s.cf)} · TS ${one(s.ts)}`;
  }
  return `${label} · Not scored: ${notScoredText(s)}`;
}

export interface Average {
  po: number;
  cf: number;
  ts: number;
  bouts: number;
}

// Mean of the SCORED bouts (null when none was scored).
export function averageOf(scores: BoutScore[]): Average | null {
  const scored = scores.filter((s) => s.scored && s.po !== null && s.cf !== null);
  if (scored.length === 0) return null;
  const mean = (values: number[]) => Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
  const po = mean(scored.map((s) => s.po as number));
  const cf = mean(scored.map((s) => s.cf as number));
  return { po, cf, ts: Math.round((po + cf) * 10) / 10, bouts: scored.length };
}

export function formatAverage(prefix: string, avg: Average): string {
  return `${prefix} (${avg.bouts} scored ${avg.bouts === 1 ? 'bout' : 'bouts'}) · PO ${one(avg.po)} · CF ${one(avg.cf)} · TS ${one(avg.ts)}`;
}

// The bouts grouped by set, in order: [{ setNumber, bouts, average }].
export function bySet(scores: BoutScore[]): { setNumber: number; bouts: BoutScore[]; average: Average | null }[] {
  const sets = new Map<number, BoutScore[]>();
  for (const s of [...scores].sort((a, b) => a.setNumber - b.setNumber || a.boutNumber - b.boutNumber)) {
    sets.set(s.setNumber, [...(sets.get(s.setNumber) ?? []), s]);
  }
  return [...sets].map(([setNumber, bouts]) => ({ setNumber, bouts, average: averageOf(bouts) }));
}

// Rows from public.bout_scores (therapist read access via RLS).
export function parseBoutScore(row: Record<string, unknown>): BoutScore | null {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : null);
  if (typeof row.session_exercise_id !== 'string' || typeof row.set_number !== 'number'
    || typeof row.bout_number !== 'number' || typeof row.scored !== 'boolean') {
    return null;
  }
  return {
    sessionExerciseId: row.session_exercise_id,
    setNumber: row.set_number,
    boutNumber: row.bout_number,
    scored: row.scored,
    po: num(row.po_score),
    cf: num(row.cf_score),
    ts: num(row.total_score),
    reason: typeof row.not_scored_reason === 'string' ? row.not_scored_reason : null,
    detectedExercise: typeof row.detected_exercise === 'string' ? row.detected_exercise : null,
  };
}

// Shown on the therapist session screen when the bout_scores request fails
// (for example the table is not deployed yet); the session itself still loads.
export const BOUT_SCORES_UNAVAILABLE =
  'AI scores unavailable right now. The session and its exercises are shown without them.';

// Groups a bout_scores response by session exercise id. A failed request
// returns null ("unavailable") instead of throwing, because AI scores are an
// optional part of the session screen. Unparseable rows are skipped.
export function groupBoutScores(result: { data: unknown; error: unknown }): Record<string, BoutScore[]> | null {
  if (result.error || !Array.isArray(result.data)) return null;
  const byExercise: Record<string, BoutScore[]> = {};
  for (const row of result.data) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const score = parseBoutScore(row as Record<string, unknown>);
    if (score) (byExercise[score.sessionExerciseId] ??= []).push(score);
  }
  return byExercise;
}

// Prescription editor hint (not enforced).
export const MULTIPLES_OF_FIVE_HINT =
  "Tip: use multiples of 5. Every 5 repetitions are scored together; leftover repetitions aren't scored.";
