// Run: node --test --experimental-strip-types src/execution/exerciseProgress.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initialProgress, progressReducer, type ExerciseProgress } from './exerciseProgress.ts';

const apply = (state: ExerciseProgress, ...events: Parameters<typeof progressReducer>[1][]) => events.reduce(progressReducer, state);

test('set_retry clears the set and its repetitions from the totals', () => {
  const start = apply(initialProgress(2, 3), { type: 'repetition' }, { type: 'repetition' }, { type: 'repetition' }, { type: 'set_complete' }, { type: 'repetition' }, { type: 'repetition' });
  const retried = progressReducer(start, { type: 'set_retry' });
  assert.deepEqual(retried, { ...start, repetitionsInSet: 0, totalRepetitions: 3 });
  assert.equal(retried.currentSet, 2);
  assert.equal(retried.setsCompleted, 1);
});

test('set_retry with nothing counted changes nothing', () => {
  const start = initialProgress(2, 3);
  assert.equal(progressReducer(start, { type: 'set_retry' }), start);
});
