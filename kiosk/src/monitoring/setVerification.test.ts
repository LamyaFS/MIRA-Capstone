// Run: node --test --experimental-strip-types src/monitoring/setVerification.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoutResult, ExerciseCheck } from './boutAnalysis.ts';
import { parseCheck } from './boutAnalysis.ts';
import {
  acceptedBouts,
  boutVerdict,
  newAttemptId,
  verificationSpeech,
  verifySet,
  type AnalysedBout,
} from './setVerification.ts';
import type { ExerciseCode } from './types.ts';

const T = { acceptConfidence: 0.7, highConfidence: 0.9, minMargin: 0.15 };

const check = (detected: ExerciseCode, confidence: number, margin: number | undefined, expected = 'E5' as ExerciseCode): ExerciseCheck => ({
  result: detected === expected ? 'match' : confidence >= 0.9 ? 'different_exercise' : 'uncertain',
  detected,
  confidence,
  ...(margin === undefined ? {} : { margin }),
});
const scored = (c: ExerciseCheck, ts = 40): BoutResult => ({ check: c, scored: true, model: 'mira15', po: null, cf: null, ts, spread: null, lowConfidence: false, modelSha256: 'x' });
const unscored = (c: ExerciseCheck): BoutResult => ({ check: c, scored: false, reason: 'not_visible' });
const NONE: ExerciseCheck = { result: 'unavailable', detected: null, confidence: null };
let n = 0;
const bout = (result: BoutResult): AnalysedBout => {
  n += 1;
  return { bout: { setNumber: 1, boutNumber: n, startMs: n * 1000, endMs: n * 1000 + 900 }, result };
};

const run = (analysed: AnalysedBout[], extra: Partial<{ expectedBouts: number; manualCount: boolean; timedOut: boolean }> = {}) =>
  verifySet({
    expected: 'E5',
    attemptId: 'a1',
    setNumber: 1,
    attemptNumber: 1,
    repetitions: 10,
    analysed,
    expectedBouts: extra.expectedBouts ?? analysed.length,
    manualCount: extra.manualCount ?? false,
    timedOut: extra.timedOut ?? false,
    thresholds: T,
  });

test('bout verdicts', () => {
  assert.equal(boutVerdict('E5', scored(check('E5', 0.95, 0.9)), T), 'verified');
  assert.equal(boutVerdict('E5', scored(check('E5', 0.7, 0.15)), T), 'verified', 'thresholds are inclusive');
  assert.equal(boutVerdict('E5', scored(check('E5', 0.69, 0.5)), T), 'uncertain');
  assert.equal(boutVerdict('E5', scored(check('E5', 0.95, 0.1)), T), 'uncertain', 'a small margin is not clear');
  assert.equal(boutVerdict('E5', scored(check('E5', 0.95, undefined)), T), 'uncertain', 'no margin counts as unclear');
  assert.equal(boutVerdict('E5', scored(check('E1', 0.95, 0.9)), T), 'mismatch');
  assert.equal(boutVerdict('E5', scored(check('E1', 0.85, 0.9)), T), 'uncertain', 'a mismatch needs the high threshold');
  assert.equal(boutVerdict('E5', unscored(NONE), T), 'no_evidence');
});

test('every bout verified -> verified, scores eligible', () => {
  const v = run([bout(scored(check('E5', 0.95, 0.9))), bout(scored(check('E5', 0.8, 0.6)))]);
  assert.equal(v.outcome, 'verified');
  assert.equal(v.reason, 'all_bouts_verified');
  assert.equal(v.scoreEligible, true);
  assert.equal(v.predictedExercise, 'E5');
  assert.equal(v.trackingSufficient, true);
});

test('confident mismatch -> wrong exercise, nothing scored kept', () => {
  const analysed = [bout(scored(check('E1', 0.97, 0.95))), bout(scored(check('E1', 0.95, 0.9)))];
  const v = run(analysed);
  assert.equal(v.outcome, 'wrong_exercise');
  assert.equal(v.predictedExercise, 'E1');
  assert.equal(v.scoreEligible, false);
  assert.deepEqual(acceptedBouts(v, analysed), []);
});

test('mismatch and verified bouts -> mixed, only verified bouts kept', () => {
  const good = bout(scored(check('E5', 0.95, 0.9)));
  const bad = bout(scored(check('E1', 0.97, 0.95)));
  const v = run([good, bad]);
  assert.equal(v.outcome, 'mixed_exercise');
  assert.deepEqual(acceptedBouts(v, [good, bad]), [good]);
});

test('low confidence -> uncertain, no accusation', () => {
  const v = run([bout(scored(check('E5', 0.6, 0.3))), bout(scored(check('E5', 0.95, 0.9)))]);
  assert.equal(v.outcome, 'uncertain');
  assert.equal(v.reason, 'low_confidence');
  assert.equal(v.scoreEligible, false);
  assert.doesNotMatch(verificationSpeech(v, { expected: 'Squat', predicted: null }), /instead/);
});

test('mismatch outweighed by uncertain bouts -> uncertain', () => {
  const v = run([bout(scored(check('E1', 0.97, 0.95))), bout(scored(check('E5', 0.5, 0.1))), bout(scored(check('E5', 0.5, 0.1)))]);
  assert.equal(v.outcome, 'uncertain');
  assert.equal(v.reason, 'conflicting_bouts');
});

test('no full bout or no evidence', () => {
  assert.equal(run([], { expectedBouts: 0 }).outcome, 'insufficient_tracking');
  assert.equal(run([], { expectedBouts: 0, manualCount: true }).outcome, 'manual_unverified');
  const none = run([bout(unscored(NONE))]);
  assert.equal(none.outcome, 'insufficient_tracking');
  assert.equal(none.reason, 'no_evidence');
  const late = run([], { expectedBouts: 2, timedOut: true });
  assert.equal(late.reason, 'timeout');
  assert.equal(late.scoreEligible, false);
});

test('too little evidence -> insufficient tracking', () => {
  const v = run([bout(scored(check('E5', 0.95, 0.9)))], { expectedBouts: 3 });
  assert.equal(v.outcome, 'insufficient_tracking');
  assert.equal(v.reason, 'too_little_evidence');
  assert.equal(v.bouts, 3);
});

test('unscored rows are always kept, scored rows only when verified', () => {
  const miss = bout(unscored(NONE));
  const good = bout(scored(check('E5', 0.95, 0.9)));
  const v = run([miss, good]);
  assert.equal(v.outcome, 'verified');
  assert.deepEqual(acceptedBouts(v, [miss, good]), [miss, good]);
  const uncertain = run([miss, bout(scored(check('E5', 0.5, 0.1)))]);
  assert.deepEqual(acceptedBouts(uncertain, [miss]), [miss]);
});

test('speech names the exercises only for a wrong exercise', () => {
  const wrong = run([bout(scored(check('E1', 0.97, 0.95)))]);
  assert.match(verificationSpeech(wrong, { expected: 'Squat', predicted: 'Arm lift' }), /arm lift instead of squat/);
  const ok = run([bout(scored(check('E5', 0.95, 0.9)))]);
  assert.equal(verificationSpeech(ok, { expected: 'Squat', predicted: null }), "Great job! You've completed this set.");
  for (const outcome of ['verified', 'wrong_exercise', 'uncertain', 'insufficient_tracking', 'mixed_exercise'] as const) {
    assert.doesNotMatch(verificationSpeech({ ...ok, outcome }, { expected: 'Squat', predicted: 'Arm lift' }), /\d/, 'no numbers to the patient');
  }
});

test('attempt ids are unique', () => {
  const ids = new Set(Array.from({ length: 50 }, newAttemptId));
  assert.equal(ids.size, 50);
});

test('parseCheck keeps the new fields only when valid', () => {
  const base = { result: 'match', detected: 'E5', confidence: 0.9 };
  assert.deepEqual(parseCheck({ ...base, expectedConfidence: 0.9, margin: 0.8 }), { ...base, expectedConfidence: 0.9, margin: 0.8 });
  assert.deepEqual(parseCheck({ ...base, expectedConfidence: 2, margin: 'x' }), base);
});
