import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoutResult } from '../monitoring/boutAnalysis.ts';
import { scoreComment, scoreSpeech } from './scoreSpeech.ts';

const CHECK = { result: 'match' as const, detected: 'E1' as const, confidence: 0.9 };
const scored = (ts: number): BoutResult => ({
  check: CHECK, scored: true, po: null, cf: null, ts, spread: 2, lowConfidence: false, modelSha256: 'ab'.repeat(32),
});
const notScored = (reason: 'not_visible' | 'two_people' | 'too_short' | 'too_long' | 'unavailable' | 'different_exercise'): BoutResult => ({
  check: reason === 'different_exercise' ? { result: 'different_exercise', detected: 'E5', confidence: 0.95 } : CHECK,
  scored: false,
  reason,
});

test('the score is said as a whole number with a comment for its band', () => {
  assert.equal(scoreSpeech(scored(38.6)), 'You scored 39 out of 50. Good work. Try to move a little slower and through the full range.');
  assert.equal(scoreComment(40), 'Great control. Keep it up!');
  assert.equal(scoreSpeech({ ...scored(42), lowConfidence: true } as BoutResult), "You scored 42 out of 50. I couldn't see all of you, so it's a rough estimate. Great control. Keep it up!");
  assert.equal(scoreComment(29.9), "Let's slow down and follow the video closely for the next ones.");
  assert.equal(scoreComment(0), "Let's slow down and follow the video closely for the next ones.");
});

test('not scored: explain only what the patient can fix', () => {
  assert.match(scoreSpeech(notScored('not_visible')) ?? '', /camera view/);
  assert.match(scoreSpeech(notScored('two_people')) ?? '', /more than one person/);
  assert.match(scoreSpeech(notScored('too_short')) ?? '', /too quick/);
  assert.equal(scoreSpeech(notScored('different_exercise')), null, 'the wrong-exercise warning already speaks');
  assert.equal(scoreSpeech(notScored('unavailable')), null);
  assert.equal(scoreSpeech(notScored('too_long')), null);
});
