import type { BoutResult } from './boutAnalysis.ts';
import type { Bout } from './bouts.ts';
import type { ExerciseCode } from './types.ts';

export type BoutVerdict = 'verified' | 'mismatch' | 'uncertain' | 'no_evidence';

export const SET_OUTCOMES = [
  'verified',
  'wrong_exercise',
  'uncertain',
  'insufficient_tracking',
  'mixed_exercise',
  'manual_unverified',
  'cancelled',
] as const;
export type SetOutcome = (typeof SET_OUTCOMES)[number];

export type SetReason =
  | 'all_bouts_verified'
  | 'high_confidence_mismatch'
  | 'mixed_bouts'
  | 'conflicting_bouts'
  | 'low_confidence'
  | 'too_little_evidence'
  | 'no_evidence'
  | 'no_full_bout'
  | 'timeout'
  | 'cancelled';

export interface VerifyThresholds {
  acceptConfidence: number;
  highConfidence: number;
  minMargin: number;
}

export interface AnalysedBout {
  bout: Bout;
  result: BoutResult;
}

export interface SetVerification {
  attemptId: string;
  setNumber: number;
  attemptNumber: number;
  expectedExercise: ExerciseCode;
  predictedExercise: ExerciseCode | null;
  predictedConfidence: number | null;
  expectedExerciseConfidence: number | null;
  confidenceMargin: number | null;
  repetitions: number;
  bouts: number;
  verdicts: BoutVerdict[];
  trackingSufficient: boolean;
  outcome: SetOutcome;
  reason: SetReason;
  scoreEligible: boolean;
}

export function boutVerdict(expected: ExerciseCode, result: BoutResult, t: VerifyThresholds): BoutVerdict {
  const { check } = result;
  if (check.result === 'unavailable' || check.detected === null || check.confidence === null) return 'no_evidence';
  const margin = check.margin ?? null;
  const clear = margin !== null && margin >= t.minMargin;
  if (check.detected === expected) return clear && check.confidence >= t.acceptConfidence ? 'verified' : 'uncertain';
  return clear && check.confidence >= t.highConfidence ? 'mismatch' : 'uncertain';
}

const mean = (values: number[]) => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000 : null);

function mostCommon(codes: ExerciseCode[]): ExerciseCode | null {
  const counts = new Map<ExerciseCode, number>();
  for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
  let best: ExerciseCode | null = null;
  for (const [code, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = code;
  return best;
}

export function verifySet(input: {
  expected: ExerciseCode;
  attemptId: string;
  setNumber: number;
  attemptNumber: number;
  repetitions: number;
  analysed: readonly AnalysedBout[];
  expectedBouts: number;
  manualCount: boolean;
  timedOut: boolean;
  thresholds: VerifyThresholds;
}): SetVerification {
  const { expected, analysed, thresholds } = input;
  const verdicts = analysed.map((a) => boutVerdict(expected, a.result, thresholds));
  const count = (v: BoutVerdict) => verdicts.filter((x) => x === v).length;
  const verified = count('verified');
  const mismatch = count('mismatch');
  const uncertain = count('uncertain');
  const evidence = verified + mismatch + uncertain;
  const total = Math.max(input.expectedBouts, analysed.length);
  const withEvidence = analysed.filter((_, i) => verdicts[i] !== 'no_evidence');
  const mismatched = analysed.filter((_, i) => verdicts[i] === 'mismatch');
  const predicted = mismatch > 0 && mismatch >= verified
    ? mostCommon(mismatched.map((a) => a.result.check.detected).filter((c): c is ExerciseCode => c !== null))
    : mostCommon(withEvidence.map((a) => a.result.check.detected).filter((c): c is ExerciseCode => c !== null));
  const forPredicted = withEvidence.filter((a) => a.result.check.detected === predicted);
  const base = {
    attemptId: input.attemptId,
    setNumber: input.setNumber,
    attemptNumber: input.attemptNumber,
    expectedExercise: expected,
    predictedExercise: predicted,
    predictedConfidence: mean(forPredicted.map((a) => a.result.check.confidence ?? 0)),
    expectedExerciseConfidence: mean(withEvidence.map((a) => a.result.check.expectedConfidence).filter((v): v is number => typeof v === 'number')),
    confidenceMargin: mean(forPredicted.map((a) => a.result.check.margin).filter((v): v is number => typeof v === 'number')),
    repetitions: input.repetitions,
    bouts: total,
    verdicts,
  };
  const decide = (outcome: SetOutcome, reason: SetReason, trackingSufficient: boolean): SetVerification => ({
    ...base,
    outcome,
    reason,
    trackingSufficient,
    scoreEligible: outcome === 'verified' || outcome === 'mixed_exercise',
  });
  if (total === 0) return decide(input.manualCount ? 'manual_unverified' : 'insufficient_tracking', 'no_full_bout', false);
  if (evidence === 0) {
    const reason: SetReason = input.timedOut ? 'timeout' : 'no_evidence';
    return decide(input.manualCount ? 'manual_unverified' : 'insufficient_tracking', reason, false);
  }
  if (mismatch > 0 && verified > 0) return decide('mixed_exercise', 'mixed_bouts', true);
  if (mismatch > 0 && mismatch >= uncertain) return decide('wrong_exercise', 'high_confidence_mismatch', true);
  if (mismatch > 0) return decide('uncertain', 'conflicting_bouts', true);
  if (uncertain > 0) return decide('uncertain', 'low_confidence', true);
  if (evidence * 2 < total) return decide('insufficient_tracking', input.timedOut ? 'timeout' : 'too_little_evidence', false);
  return decide('verified', 'all_bouts_verified', true);
}

export function acceptedBouts(verification: SetVerification, analysed: readonly AnalysedBout[]): AnalysedBout[] {
  return analysed.filter((a, i) => {
    if (!a.result.scored) return true;
    return verification.scoreEligible && verification.verdicts[i] === 'verified';
  });
}

export function verificationSpeech(v: SetVerification, names: { expected: string; predicted: string | null }): string {
  switch (v.outcome) {
    case 'verified':
      return "Great job! You've completed this set.";
    case 'wrong_exercise':
      return names.predicted
        ? `It looks like you were doing ${names.predicted.toLowerCase()} instead of ${names.expected.toLowerCase()}. Let's review the correct movement and try this set again.`
        : `It looks like that wasn't ${names.expected.toLowerCase()}. Let's review the correct movement and try this set again.`;
    case 'mixed_exercise':
      return `Some of those repetitions didn't look like ${names.expected.toLowerCase()}. You can try this set again or continue.`;
    case 'uncertain':
      return "I couldn't clearly recognize your movements. You can try again or continue.";
    default:
      return "I couldn't see your movements clearly enough to assess this set.";
  }
}

export const REPEAT_PREPARE_TEXT = "Take a moment to rest. When you're ready, we'll try this set again.";

export function newAttemptId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
