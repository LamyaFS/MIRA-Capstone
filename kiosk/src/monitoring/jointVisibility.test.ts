// Run: node --test --experimental-strip-types src/monitoring/jointVisibility.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  HINT_TEXT,
  hintText,
  isFresh,
  JOINT_KEYS,
  LIVE_HINT_MS,
  NO_HINT,
  parseJointVisibility,
  PREPARE_HINT_MS,
  READY_MS,
  stepHint,
  visibilityIssue,
  type JointKey,
  type JointVisibility,
} from './jointVisibility.ts';

const all = (value: boolean | null) => Object.fromEntries(JOINT_KEYS.map((k) => [k, value])) as Record<JointKey, boolean | null>;
const vis = (missing: JointKey[], persons: number | null = 1, updatedMs = 1000): JointVisibility => {
  const joints = all(true);
  for (const key of missing) joints[key] = false;
  return { joints, personsInView: persons, updatedMs };
};

test('twelve joints in the model order', () => {
  assert.equal(JOINT_KEYS.length, 12);
  assert.equal(JOINT_KEYS[0], 'left_shoulder');
  assert.equal(JOINT_KEYS[11], 'right_ankle');
});

test('parse accepts the service shape and rejects anything else', () => {
  const good = { joints: all(true), personsInView: 1, updatedMs: 5 };
  assert.deepEqual(parseJointVisibility(good), good);
  assert.deepEqual(parseJointVisibility({ ...good, joints: all(null), personsInView: null }), { joints: all(null), personsInView: null, updatedMs: 5 });
  assert.equal(parseJointVisibility(null), null);
  assert.equal(parseJointVisibility([]), null);
  assert.equal(parseJointVisibility({ ...good, joints: { ...all(true), left_knee: 1 } }), null);
  const missingKey = all(true) as Record<string, boolean | null>;
  delete missingKey.right_ankle;
  assert.equal(parseJointVisibility({ ...good, joints: missingKey }), null);
  assert.equal(parseJointVisibility({ ...good, personsInView: -1 }), null);
  assert.equal(parseJointVisibility({ ...good, personsInView: 1.5 }), null);
  assert.equal(parseJointVisibility({ ...good, updatedMs: 'x' }), null);
});

test('freshness', () => {
  const v = vis([], 1, 1000);
  assert.equal(isFresh(v, 1500, 1000), true);
  assert.equal(isFresh(v, 2001, 1000), false);
  assert.equal(isFresh(v, -1, 1000), false);
  assert.equal(isFresh(null, 1000, 1000), false);
});

test('issue priority', () => {
  assert.equal(visibilityIssue(vis([], 2)), 'many_people');
  assert.equal(visibilityIssue(vis(['left_knee'], 3)), 'many_people');
  assert.equal(visibilityIssue(vis([], 0)), 'nobody');
  assert.equal(visibilityIssue(vis([], null)), null);
  assert.equal(visibilityIssue({ joints: { ...all(true), left_knee: null }, personsInView: 1, updatedMs: 0 }), null);
  assert.equal(visibilityIssue(vis([])), 'ok');
  assert.equal(visibilityIssue(vis(['left_knee', 'right_knee', 'left_ankle', 'right_ankle', 'left_wrist', 'right_wrist'])), 'several');
  assert.equal(visibilityIssue(vis(['left_shoulder', 'left_elbow', 'left_wrist'])), 'one_side');
  assert.equal(visibilityIssue(vis(['left_ankle', 'right_ankle'])), 'legs');
  assert.equal(visibilityIssue(vis(['right_knee'])), 'legs');
  assert.equal(visibilityIssue(vis(['left_wrist', 'right_wrist'])), 'wrists');
  assert.equal(visibilityIssue(vis(['right_elbow'])), 'upper');
  assert.equal(visibilityIssue(vis(['left_hip'])), 'other');
});

test('a hint appears only after it has held, one at a time', () => {
  let s = stepHint(NO_HINT, 'legs', 0, PREPARE_HINT_MS);
  assert.equal(hintText(s), null);
  s = stepHint(s, 'legs', PREPARE_HINT_MS - 1, PREPARE_HINT_MS);
  assert.equal(hintText(s), null);
  s = stepHint(s, 'legs', PREPARE_HINT_MS, PREPARE_HINT_MS);
  assert.equal(hintText(s), HINT_TEXT.legs);
  s = stepHint(s, 'wrists', PREPARE_HINT_MS + 100, PREPARE_HINT_MS);
  assert.equal(hintText(s), HINT_TEXT.legs, 'the shown hint stays until the new one has held');
  s = stepHint(s, 'legs', PREPARE_HINT_MS + 200, PREPARE_HINT_MS);
  s = stepHint(s, 'wrists', PREPARE_HINT_MS + 300, PREPARE_HINT_MS);
  s = stepHint(s, 'wrists', 2 * PREPARE_HINT_MS + 300, PREPARE_HINT_MS);
  assert.equal(hintText(s), HINT_TEXT.wrists);
});

test('ready needs two seconds of everything visible', () => {
  let s = stepHint(NO_HINT, 'ok', 0, PREPARE_HINT_MS);
  s = stepHint(s, 'ok', READY_MS - 1, PREPARE_HINT_MS);
  assert.equal(s.shown, null);
  s = stepHint(s, 'ok', READY_MS, PREPARE_HINT_MS);
  assert.equal(hintText(s), 'Ready! We can see you.');
});

test('live mode waits three seconds and never shows ready', () => {
  let s = stepHint(NO_HINT, 'legs', 0, LIVE_HINT_MS, true);
  s = stepHint(s, 'legs', LIVE_HINT_MS - 1, LIVE_HINT_MS, true);
  assert.equal(s.shown, null);
  s = stepHint(s, 'legs', LIVE_HINT_MS, LIVE_HINT_MS, true);
  assert.equal(s.shown, 'legs');
  s = stepHint(s, 'ok', LIVE_HINT_MS + 10, LIVE_HINT_MS, true);
  s = stepHint(s, 'ok', LIVE_HINT_MS + 10 + READY_MS, LIVE_HINT_MS, true);
  assert.equal(s.shown, null);
});

test('unknown clears the hint', () => {
  let s = stepHint(NO_HINT, 'legs', 0, 0);
  assert.equal(s.shown, 'legs');
  s = stepHint(s, null, 10, 0);
  assert.deepEqual(s, NO_HINT);
});
