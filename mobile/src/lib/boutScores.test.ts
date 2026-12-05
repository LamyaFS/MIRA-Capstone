// Run: node --test --experimental-strip-types mobile/src/lib/boutScores.test.ts
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AI_ESTIMATE,
  averageOf,
  BOUT_SCORE_COLUMNS,
  BOUT_SCORE_COLUMNS_BEFORE_MIRA15,
  BOUT_SCORES_UNAVAILABLE,
  boutScoreNote,
  bySet,
  formatAverage,
  formatBoutScore,
  groupBoutScores,
  isMissingColumn,
  LOW_CONFIDENCE,
  MULTIPLES_OF_FIVE_HINT,
  parseBoutScore,
  type BoutScore,
} from './boutScores.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE = join(HERE, '../..');

// An older KIMORE row (PO + CF), or a not-scored one when po is null.
const bout = (set: number, n: number, po: number | null, cf: number | null, extra: Partial<BoutScore> = {}): BoutScore => ({
  sessionExerciseId: 'se', setNumber: set, boutNumber: n, scored: po !== null, po, cf,
  ts: po !== null && cf !== null ? po + cf : null, model: po !== null ? 'kimore' : null, lowConfidence: false,
  reason: po === null ? 'not_visible' : null, detectedExercise: null, ...extra,
});
// A MIRA15 row: TS only.
const mira = (set: number, n: number, ts: number, lowConfidence = false): BoutScore => ({
  sessionExerciseId: 'se', setNumber: set, boutNumber: n, scored: true, po: null, cf: null, ts, model: 'mira15', lowConfidence,
  reason: null, detectedExercise: null,
});

test('per-bout lines with their repetitions; a different exercise is named', () => {
  assert.equal(formatBoutScore(mira(1, 1, 37.44)), 'Bout 1 (reps 1–5) · TS 37.4 / 50', 'MIRA15: total out of 50');
  assert.equal(formatBoutScore(mira(1, 3, 21.3, true)), 'Bout 3 (reps 11–15) · TS 21.3 / 50', 'the tag is shown next to it');
  assert.equal(formatBoutScore(bout(1, 1, 12.3, 27)), 'Bout 1 (reps 1–5) · PO 12.3 · CF 27.0 · TS 39.3 / 50', 'older KIMORE row');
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
  assert.deepEqual(sets[0].average, { po: 11, cf: 26, ts: 37, bouts: 2, lowConfidence: 0 });
  assert.deepEqual(sets[1].average, { po: 6, cf: 14, ts: 20, bouts: 1, lowConfidence: 0 }, 'the wrong-exercise bout is left out');
  const all = averageOf(scores);
  assert.deepEqual(all, { po: 9.3, cf: 22, ts: 31.3, bouts: 3, lowConfidence: 0 });
  assert.equal(formatAverage('Exercise average', all!), 'Exercise average (3 scored bouts) · PO 9.3 · CF 22.0 · TS 31.3 / 50');
  assert.equal(formatAverage('Set average', sets[1].average!), 'Set average (1 scored bout) · PO 6.0 · CF 14.0 · TS 20.0 / 50');
  assert.equal(averageOf([bout(1, 1, null, null)]), null, 'nothing scored: no average');
  assert.equal(averageOf([]), null);
});

test('MIRA15: averages are mean TS; low-confidence bouts count, and are counted', () => {
  const scores = [mira(1, 1, 40), mira(1, 2, 30, true), bout(1, 3, null, null), mira(2, 1, 20.05)];
  const sets = bySet(scores);
  assert.deepEqual(sets[0].average, { ts: 35, bouts: 2, lowConfidence: 1, po: null, cf: null });
  assert.equal(formatAverage('Set average', sets[0].average!), 'Set average (2 scored bouts, 1 low confidence) · TS 35.0 / 50');
  assert.equal(formatAverage('Exercise average', averageOf(scores)!), 'Exercise average (3 scored bouts, 1 low confidence) · TS 30.0 / 50');
  // A set mixing an older KIMORE row with MIRA15 rows: TS only (no PO/CF mean over part of the bouts).
  assert.deepEqual(averageOf([bout(1, 1, 12, 28), mira(1, 2, 30)]), { ts: 35, bouts: 2, lowConfidence: 0, po: null, cf: null });
  assert.equal(LOW_CONFIDENCE, 'Low confidence');
});

test('the note names MIRA15 as not yet evaluated, and KIMORE only when such rows are shown', () => {
  const only = boutScoreNote([mira(1, 1, 30)]);
  assert.match(only, /total score out of 50/);
  assert.match(only, /"Low confidence"/);
  assert.match(only, /not been evaluated yet/);
  assert.match(only, /Not a clinical assessment/);
  assert.doesNotMatch(only, /KIMORE/);
  assert.match(boutScoreNote([mira(1, 1, 30), bout(1, 2, 12, 28)]), /KIMORE-trained models \(typical error about 5 points out of 50\)/);
});

test('rows from bout_scores (numeric columns may arrive as strings)', () => {
  assert.deepEqual(
    parseBoutScore({ session_exercise_id: 'se', set_number: 2, bout_number: 1, scored: false, po_score: null, cf_score: null,
      total_score: null, not_scored_reason: 'different_exercise', detected_exercise: 'E2' }),
    { sessionExerciseId: 'se', setNumber: 2, boutNumber: 1, scored: false, po: null, cf: null, ts: null,
      model: null, lowConfidence: false, reason: 'different_exercise', detectedExercise: 'E2' },
  );
  assert.deepEqual(
    parseBoutScore({ session_exercise_id: 'se', set_number: 1, bout_number: 2, scored: true, po_score: null, cf_score: null,
      total_score: '21.3', model_kind: 'mira15', low_confidence: true, not_scored_reason: null, detected_exercise: null }),
    { sessionExerciseId: 'se', setNumber: 1, boutNumber: 2, scored: true, po: null, cf: null, ts: 21.3,
      model: 'mira15', lowConfidence: true, reason: null, detectedExercise: null },
    'MIRA15, low confidence',
  );
  const before = parseBoutScore({ session_exercise_id: 'se', set_number: 1, bout_number: 1, scored: true, po_score: 12,
    cf_score: 27, total_score: 39 });
  assert.equal(before?.model, 'kimore', 'a row read without model_kind (before the migration) with PO + CF is KIMORE');
  assert.equal(before?.lowConfidence, false);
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
  // Before the MIRA15 migration the new columns are missing: the screen retries with the old ones.
  assert.equal(isMissingColumn({ code: '42703', message: 'column bout_scores.model_kind does not exist' }), true);
  assert.equal(isMissingColumn(missingTable), false);
  assert.equal(isMissingColumn(null), false);
  assert.match(BOUT_SCORE_COLUMNS, /\bmodel_kind\b.*\blow_confidence\b/);
  assert.equal(BOUT_SCORE_COLUMNS.replace('model_kind, low_confidence, ', ''), BOUT_SCORE_COLUMNS_BEFORE_MIRA15);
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
  assert.match(body, /selectBouts\(BOUT_SCORE_COLUMNS\)\s*\.then\(\(first\) => \(isMissingColumn\(first\.error\) \? selectBouts\(BOUT_SCORE_COLUMNS_BEFORE_MIRA15\) : first\)\)/);
  assert.match(body, /boutScoresUnavailable: true/);
  assert.match(body, /fetchActivePatients\(\)\.catch\(/, 'the patient name is optional');
  assert.match(body, /if \(result\.error\) throw result\.error;/, 'the session row itself is still required');
  const screen = readFileSync(join(MOBILE, 'app/therapist/sessions/[sessionId].tsx'), 'utf8');
  assert.match(screen, /\{item\.boutScoresUnavailable \? <InfoNote message=\{BOUT_SCORES_UNAVAILABLE\} \/> : null\}/);
  assert.match(screen, /item\.patientName \?\? 'Patient'/);
});
