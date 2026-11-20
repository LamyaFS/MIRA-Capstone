// Run: node --test --experimental-strip-types src/monitoring/setScoring.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { readMonitorConfig } from './config.ts';
import { parseScoreResult, scoreSet, toServiceSeconds } from './setScoring.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const source = (rel: string) => readFileSync(join(HERE, rel), 'utf8').replace(/\/\/.*$/gm, '');
const SHA = 'ab'.repeat(32);
const SCORED = { v: 1, exercise: 'E5', scored: true, po: 12.3, cf: 27, ts: 39.3, chunks: 2, reps: 10, longSet: false, modelSha256: SHA };

// A fake pose service: /v1/health with frameTime, then /v1/score/...
function fakeService(frameTime: number, score: { status: number; body: unknown }[], calls: string[] = []) {
  const queue = [...score];
  return (async (url: string | URL | Request) => {
    const u = String(url);
    calls.push(u);
    if (u.endsWith('/v1/health')) return new Response(JSON.stringify({ ok: true, frameTime }), { status: 200 });
    const next = queue.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
}

test('results are parsed strictly; TS is recomputed from PO + CF', () => {
  assert.deepEqual(parseScoreResult(SCORED), { scored: true, po: 12.3, cf: 27, ts: 39.3, chunks: 2, longSet: false, modelSha256: SHA });
  assert.deepEqual(parseScoreResult({ ...SCORED, ts: 99 }), parseScoreResult(SCORED), 'a wrong TS from the service is ignored');
  assert.deepEqual(parseScoreResult({ scored: false, reason: 'two_people' }), { scored: false, reason: 'two_people' });
  for (const bad of [null, {}, { ...SCORED, po: 16 }, { ...SCORED, cf: -1 }, { ...SCORED, chunks: 0 }, { ...SCORED, modelSha256: 'x' },
    { scored: false, reason: 'tired' }, { scored: 'yes' }]) {
    assert.deepEqual(parseScoreResult(bad), { scored: false, reason: 'unavailable' }, JSON.stringify(bad));
  }
});

test('kiosk times are converted to service seconds', () => {
  assert.equal(toServiceSeconds(1_000_000, -900), '100.000');
  assert.equal(toServiceSeconds(1_000_500, -900), '100.500');
  assert.equal(toServiceSeconds(1_000, -900), '0.000', 'never negative');
});

test('scoring a set: health, then the set span in service time', async () => {
  const calls: string[] = [];
  // Kiosk clock 1 000 000 ms = 1000 s; service clock 50 s -> offset -950 s.
  const result = await scoreSet('http://127.0.0.1:8766/', { code: 'E5' }, 990_000, 1_000_000,
    fakeService(50, [{ status: 200, body: SCORED }], calls), () => 1_000_000);
  assert.equal(result.scored, true);
  assert.deepEqual(calls, ['http://127.0.0.1:8766/v1/health', 'http://127.0.0.1:8766/v1/score/E5/40.000/50.000']);
});

test('busy: one retry; any failure is "unavailable" and nothing throws', async () => {
  const calls: string[] = [];
  const retried = await scoreSet('http://127.0.0.1:8766', { code: 'E1' }, 0, 10_000,
    fakeService(100, [{ status: 429, body: { code: 'busy' } }, { status: 200, body: { scored: false, reason: 'too_short' } }], calls),
    () => 10_000);
  assert.deepEqual(retried, { scored: false, reason: 'too_short' });
  assert.equal(calls.filter((c) => c.includes('/v1/score/')).length, 2);
  const unavailable = { scored: false, reason: 'unavailable' };
  const down = (async () => { throw new TypeError('refused'); }) as typeof fetch;
  assert.deepEqual(await scoreSet('http://127.0.0.1:8766', { code: 'E5' }, 0, 10_000, down), unavailable);
  assert.deepEqual(await scoreSet('http://127.0.0.1:8766', { code: 'E5' }, 0, 10_000, fakeService(Number.NaN, [])), unavailable);
  assert.deepEqual(await scoreSet('http://127.0.0.1:8766', { code: 'E5' }, 0, 10_000, fakeService(10, [{ status: 500, body: {} }])), unavailable);
  assert.deepEqual(await scoreSet('http://127.0.0.1:8766', { code: 'E9' }, 0, 10_000, fakeService(10, [])), unavailable, 'unknown exercise');
  assert.deepEqual(await scoreSet('http://127.0.0.1:8766', { code: 'E5' }, 10_000, 10_000, fakeService(10, [])), unavailable, 'empty span');
});

test('flag: off by default, exactly "true"', () => {
  assert.equal(readMonitorConfig({ production: true }).scoring, false);
  assert.equal(readMonitorConfig({ production: true, scoring: 'TRUE' }).scoring, false);
  assert.equal(readMonitorConfig({ production: true, scoring: 'true' }).scoring, true);
});

test('wiring: background only, never through the session flow, nothing for the patient', () => {
  const runner = source('../components/SessionRunner.tsx');
  // Scoring runs in a detached async task and is saved with its own silent call.
  assert.match(runner, /void \(async \(\) => \{\s*try \{\s*const result = await scoreSet\(/);
  assert.match(runner, /await recordSetScore\(sessionId, exercise\.sequenceNumber, setNumber, result\);/);
  assert.doesNotMatch(runner, /send\(\{[^}]*record_set_score/, 'never through send (busy state / on-screen errors)');
  assert.match(runner, /onSetComplete=\{scoringEnabled \?/);
  // The live screen reports a set only when Complete Set was accepted.
  const screens = source('../components/ExerciseScreens.tsx');
  assert.match(screens, /const next = progressReducer\(progress, event\);\s*if \(next === progress\) return;/);
  assert.match(screens, /if \(event\.type !== 'set_complete'\) return;\s*const now = Date\.now\(\);\s*onSetComplete\?\./);
  // A set starts when the rest ENDS (the rest is never part of a set).
  assert.match(screens, /const endRest = useCallback\(\(\) => \{\s*setRest\(null\);\s*setStartRef\.current = Date\.now\(\);/);
  assert.match(screens, /onSetComplete\?\.\(progress\.currentSet, setStartRef\.current, now\)/);
  // The score is rendered only in the testing overlay (behind VITE_MIRA_MONITOR_DEBUG).
  assert.equal(screens.match(/lastSetScore/g)?.length, 4, 'prop type, default, overlay condition, overlay prop');
  for (const file of ['../components/SessionSummary.tsx', '../components/ExerciseResultScreen.tsx']) {
    assert.doesNotMatch(source(file), /SetScoreResult|lastSetScore|po_score|\bPO\b/, file);
  }
  // TS is never sent: the database computes it.
  const kiosk = source('../services/kiosk.ts');
  const record = kiosk.slice(kiosk.indexOf('export async function recordSetScore'));
  assert.doesNotMatch(record, /\bts\b\s*:/);
  assert.match(record, /action: 'record_set_score'/);
});
