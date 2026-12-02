// Run: node --test --experimental-strip-types mobile/src/lib/boutScores.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AI_ESTIMATE,
  averageOf,
  BOUT_SCORES_UNAVAILABLE,
  bySet,
  formatAverage,
  formatBoutScore,
  groupBoutScores,
  MULTIPLES_OF_FIVE_HINT,
  parseBoutScore,
  type BoutScore,
} from './boutScores.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE = join(HERE, '../..');

const bout = (set: number, n: number, po: number | null, cf: number | null, extra: Partial<BoutScore> = {}): BoutScore => ({
  sessionExerciseId: 'se', setNumber: set, boutNumber: n, scored: po !== null, po, cf,
  ts: po !== null && cf !== null ? po + cf : null, reason: po === null ? 'not_visible' : null, detectedExercise: null, ...extra,
});

test('per-bout lines with their repetitions; a different exercise is named', () => {
  assert.equal(formatBoutScore(bout(1, 1, 12.3, 27)), 'Bout 1 (reps 1–5) · PO 12.3 · CF 27.0 · TS 39.3');
  assert.equal(formatBoutScore(bout(1, 2, null, null)), 'Bout 2 (reps 6–10) · Not scored: patient not visible enough');
  assert.equal(formatBoutScore(bout(2, 1, null, null, { reason: 'different_exercise', detectedExercise: 'E2' })),
    'Bout 1 (reps 1–5) · Not scored: looked like Lateral Trunk Tilt');
  assert.equal(formatBoutScore(bout(2, 1, null, null, { reason: 'different_exercise' })),
    'Bout 1 (reps 1–5) · Not scored: looked like a different exercise');
  assert.equal(AI_ESTIMATE, 'AI estimate');
});

test('set and exercise averages = mean of the SCORED bouts only', () => {
  // The squat demo: set 1 two good bouts; set 2 one wrong exercise + one poor bout.
  const scores = [bout(2, 2, 6, 14), bout(1, 1, 12, 28), bout(2, 1, null, null, { reason: 'different_exercise', detectedExercise: 'E2' }),
    bout(1, 2, 10, 24)];
  const sets = bySet(scores);
  assert.deepEqual(sets.map((s) => [s.setNumber, s.bouts.map((b) => b.boutNumber)]), [[1, [1, 2]], [2, [1, 2]]]);
  assert.deepEqual(sets[0].average, { po: 11, cf: 26, ts: 37, bouts: 2 });
  assert.deepEqual(sets[1].average, { po: 6, cf: 14, ts: 20, bouts: 1 }, 'the wrong-exercise bout is left out');
  const all = averageOf(scores);
  assert.deepEqual(all, { po: 9.3, cf: 22, ts: 31.3, bouts: 3 });
  assert.equal(formatAverage('Exercise average', all!), 'Exercise average (3 scored bouts) · PO 9.3 · CF 22.0 · TS 31.3');
  assert.equal(formatAverage('Set average', sets[1].average!), 'Set average (1 scored bout) · PO 6.0 · CF 14.0 · TS 20.0');
  assert.equal(averageOf([bout(1, 1, null, null)]), null, 'nothing scored: no average');
  assert.equal(averageOf([]), null);
});

test('rows from bout_scores (numeric columns may arrive as strings)', () => {
  assert.deepEqual(
    parseBoutScore({ session_exercise_id: 'se', set_number: 2, bout_number: 1, scored: false, po_score: null, cf_score: null,
      total_score: null, not_scored_reason: 'different_exercise', detected_exercise: 'E2' }),
    { sessionExerciseId: 'se', setNumber: 2, boutNumber: 1, scored: false, po: null, cf: null, ts: null,
      reason: 'different_exercise', detectedExercise: 'E2' },
  );
  assert.equal(parseBoutScore({ session_exercise_id: 'se', set_number: 1, bout_number: 1, scored: true, po_score: '12.3',
    cf_score: 27, total_score: '39.3' })?.ts, 39.3);
  assert.equal(parseBoutScore({ session_exercise_id: 'se', set_number: 1, scored: true }), null, 'no bout number');
});

test('the prescription editor shows the multiples-of-5 hint (not enforced)', () => {
  const editor = readFileSync(join(MOBILE, 'app/therapist/prescription-editor.tsx'), 'utf8');
  assert.match(editor, /<InfoNote message=\{MULTIPLES_OF_FIVE_HINT\} \/>/);
  assert.equal(MULTIPLES_OF_FIVE_HINT,
    "Tip: use multiples of 5. Every 5 repetitions are scored together; leftover repetitions aren't scored.");
  assert.doesNotMatch(editor, /% ?5|multipleOf/, 'a hint only: nothing is refused');
});

test('patients never see bout scores: no patient file uses them', () => {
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
    assert.doesNotMatch(readFileSync(file, 'utf8'), /bout_scores|boutScores|BoutScoresList/, file);
  }
  const therapist = readFileSync(join(MOBILE, 'app/therapist/sessions/[sessionId].tsx'), 'utf8');
  assert.match(therapist, /<BoutScoresList scores=/);
  const service = readFileSync(join(MOBILE, 'src/services/therapist.ts'), 'utf8');
  assert.match(service, /\.from\('bout_scores'\)/);
  assert.doesNotMatch(service, /set_scores|chunks_scored|long_set/);
});

test('a failed bout_scores request means "unavailable", never an error for the whole session', () => {
  // Hosted before the migration: PostgREST answers with this error and no data.
  const missingTable = { code: 'PGRST205', message: "Could not find the table 'public.bout_scores' in the schema cache" };
  assert.equal(groupBoutScores({ data: null, error: missingTable }), null);
  assert.equal(groupBoutScores({ data: undefined, error: null }), null, 'no data at all');
  assert.deepEqual(groupBoutScores({ data: [], error: null }), {}, 'deployed but empty: available, nothing to show');
  const grouped = groupBoutScores({
    data: [
      { session_exercise_id: 'a', set_number: 1, bout_number: 1, scored: true, po_score: 12, cf_score: 27, total_score: 39 },
      { session_exercise_id: 'b', set_number: 1, bout_number: 1, scored: false, not_scored_reason: 'not_visible' },
      { session_exercise_id: 'a', set_number: 1, bout_number: 2, scored: true, po_score: 10, cf_score: 24, total_score: 34 },
      { session_exercise_id: 'a', set_number: 1 }, // unparseable: skipped
      null,
    ],
    error: null,
  });
  assert.deepEqual(Object.keys(grouped!).sort(), ['a', 'b']);
  assert.deepEqual(grouped!.a.map((b) => b.boutNumber), [1, 2]);
  assert.equal(BOUT_SCORES_UNAVAILABLE,
    'AI scores unavailable right now. The session and its exercises are shown without them.');
});

test('the session screen survives optional sections failing', () => {
  const service = readFileSync(join(MOBILE, 'src/services/therapist.ts'), 'utf8');
  const start = service.indexOf('export function fetchTherapistSession(');
  const body = service.slice(start, service.indexOf('\n}\n', start));
  assert.doesNotMatch(body, /throw scores\.error|scores\.error/, 'bout_scores errors must not fail the session');
  assert.match(body, /\.then\(groupBoutScores, \(\) => null\)/, 'rejections are caught too');
  assert.match(body, /boutScoresUnavailable: true/);
  assert.match(body, /fetchActivePatients\(\)\.catch\(/, 'the patient name is optional');
  assert.match(body, /if \(result\.error\) throw result\.error;/, 'the session row itself is still required');
  const screen = readFileSync(join(MOBILE, 'app/therapist/sessions/[sessionId].tsx'), 'utf8');
  assert.match(screen, /\{item\.boutScoresUnavailable \? <InfoNote message=\{BOUT_SCORES_UNAVAILABLE\} \/> : null\}/);
  assert.match(screen, /item\.patientName \?\? 'Patient'/);
});
