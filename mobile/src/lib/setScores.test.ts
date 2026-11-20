// Run: node --test --experimental-strip-types mobile/src/lib/setScores.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { AI_ESTIMATE, exerciseAverage, formatAverage, formatSetScore, parseSetScore, type SetScore } from './setScores.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE = join(HERE, '../..');

const set = (n: number, po: number | null, cf: number | null, extra: Partial<SetScore> = {}): SetScore => ({
  sessionExerciseId: 'se', setNumber: n, scored: po !== null, po, cf, ts: po !== null && cf !== null ? po + cf : null,
  chunks: po !== null ? 1 : null, longSet: false, reason: po === null ? 'not_visible' : null, ...extra,
});

test('per-set lines, labelled parts and long sets', () => {
  assert.equal(formatSetScore(set(1, 12.3, 27)), 'Set 1 · PO 12.3 · CF 27.0 · TS 39.3');
  assert.equal(formatSetScore(set(2, 10, 20, { chunks: 2 })), 'Set 2 · PO 10.0 · CF 20.0 · TS 30.0 · 2 parts');
  assert.equal(formatSetScore(set(3, 10, 20, { longSet: true })), 'Set 3 · PO 10.0 · CF 20.0 · TS 30.0 · long set');
  assert.equal(formatSetScore(set(4, null, null)), 'Set 4 · Not scored: patient not visible enough');
  assert.equal(formatSetScore(set(5, null, null, { reason: 'different_exercise' })), 'Set 5 · Not scored: looked like a different exercise');
  assert.equal(AI_ESTIMATE, 'AI estimate');
});

test('exercise average = mean of the SCORED sets only', () => {
  const avg = exerciseAverage([set(1, 12, 28), set(2, null, null), set(3, 10, 24)]);
  assert.deepEqual(avg, { po: 11, cf: 26, ts: 37, sets: 2 });
  assert.equal(formatAverage(avg!), 'Average of 2 scored sets · PO 11.0 · CF 26.0 · TS 37.0');
  assert.equal(exerciseAverage([set(1, null, null)]), null, 'nothing scored: no average');
  assert.equal(exerciseAverage([]), null);
  assert.deepEqual(exerciseAverage([set(1, 12.34, 27.06)]), { po: 12.3, cf: 27.1, ts: 39.4, sets: 1 });
});

test('rows from set_scores (numeric columns may arrive as strings)', () => {
  assert.deepEqual(
    parseSetScore({ session_exercise_id: 'se', set_number: 1, scored: true, po_score: '12.3', cf_score: 27, total_score: '39.3',
      chunks_scored: 2, long_set: false, not_scored_reason: null }),
    { sessionExerciseId: 'se', setNumber: 1, scored: true, po: 12.3, cf: 27, ts: 39.3, chunks: 2, longSet: false, reason: null },
  );
  assert.equal(parseSetScore({ set_number: 1 }), null);
});

test('patients never see set scores: no patient file uses them', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk(join(MOBILE, 'app/patient'));
  walk(join(MOBILE, 'src/components/patient'));
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /set_scores|setScores|SetScoresList/, file);
  }
  const therapist = readFileSync(join(MOBILE, 'app/therapist/sessions/[sessionId].tsx'), 'utf8');
  assert.match(therapist, /<SetScoresList scores=/);
});
