// AI movement-quality estimates per set (therapist app only; docs/scoring.md).
// PO 0-15, CF 0-35, TS = PO + CF (0-50), from the KIMORE scoring models on the
// robot. 5-fold subject-independent accuracy on KIMORE: MAE 4.3-5.5 / 50,
// R2 0.43-0.65. Never shown to patients.

export interface SetScore {
  sessionExerciseId: string;
  setNumber: number;
  scored: boolean;
  po: number | null;
  cf: number | null;
  ts: number | null;
  chunks: number | null;
  longSet: boolean;
  reason: string | null;
}

export const AI_ESTIMATE = 'AI estimate';
export const SET_SCORE_NOTE =
  'AI estimate from KIMORE-trained models (typical error about 5 points out of 50). Not a clinical assessment.';

export const NOT_SCORED_LABELS: Record<string, string> = {
  too_short: 'set too short',
  too_long: 'set too long',
  not_visible: 'patient not visible enough',
  two_people: 'more than one person in view',
  different_exercise: 'looked like a different exercise',
  unavailable: 'scoring unavailable',
};

const one = (n: number) => n.toFixed(1);

// "Set 1 · PO 12.3 · CF 27.0 · TS 39.3" or "Set 2 · Not scored: patient not visible enough"
export function formatSetScore(s: SetScore): string {
  if (s.scored && s.po !== null && s.cf !== null && s.ts !== null) {
    const extra = s.longSet ? ' · long set' : s.chunks && s.chunks > 1 ? ` · ${s.chunks} parts` : '';
    return `Set ${s.setNumber} · PO ${one(s.po)} · CF ${one(s.cf)} · TS ${one(s.ts)}${extra}`;
  }
  return `Set ${s.setNumber} · Not scored: ${NOT_SCORED_LABELS[s.reason ?? ''] ?? 'unknown reason'}`;
}

// The exercise average: mean of its SCORED sets (null when none was scored).
export function exerciseAverage(scores: SetScore[]): { po: number; cf: number; ts: number; sets: number } | null {
  const scored = scores.filter((s) => s.scored && s.po !== null && s.cf !== null);
  if (scored.length === 0) return null;
  const mean = (values: number[]) => Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
  const po = mean(scored.map((s) => s.po as number));
  const cf = mean(scored.map((s) => s.cf as number));
  return { po, cf, ts: Math.round((po + cf) * 10) / 10, sets: scored.length };
}

export function formatAverage(avg: { po: number; cf: number; ts: number; sets: number }): string {
  return `Average of ${avg.sets} scored ${avg.sets === 1 ? 'set' : 'sets'} · PO ${one(avg.po)} · CF ${one(avg.cf)} · TS ${one(avg.ts)}`;
}

// Rows from public.set_scores (therapist read access via RLS).
export function parseSetScore(row: Record<string, unknown>): SetScore | null {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : null);
  if (typeof row.session_exercise_id !== 'string' || typeof row.set_number !== 'number' || typeof row.scored !== 'boolean') {
    return null;
  }
  return {
    sessionExerciseId: row.session_exercise_id,
    setNumber: row.set_number,
    scored: row.scored,
    po: num(row.po_score),
    cf: num(row.cf_score),
    ts: num(row.total_score),
    chunks: typeof row.chunks_scored === 'number' ? row.chunks_scored : null,
    longSet: row.long_set === true,
    reason: typeof row.not_scored_reason === 'string' ? row.not_scored_reason : null,
  };
}
