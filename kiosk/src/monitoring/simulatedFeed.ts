// DEVELOPMENT ONLY: simulated prediction feed for the dev preview and tests.
// Loaded only inside an import.meta.env.DEV branch (see useActivityMonitor),
// so production builds never contain it. Produces one window per second.

import type { PredictionFeed } from './feed.ts';
import { EXERCISE_CODES, type Prediction } from './types.ts';

export type Scenario = 'correct' | 'wrong' | 'low_confidence' | 'not_visible' | 'two_people' | 'offline';

export const SCENARIO_LABELS: Record<Scenario, string> = {
  correct: 'Correct exercise',
  wrong: 'Wrong exercise',
  low_confidence: 'Low confidence',
  not_visible: 'Not clearly visible',
  two_people: 'Two people in view',
  offline: 'Pose service offline',
};

function probsFor(code: string, confidence: number): number[] {
  const rest = (1 - confidence) / 4;
  return EXERCISE_CODES.map((c) => (c === code ? confidence : rest));
}

export class SimulatedFeed implements PredictionFeed {
  readonly kind = 'simulated' as const;
  scenario: Scenario = 'correct';
  private readonly expectedCode: () => string;
  private readonly now: () => number;
  private readonly scenarioSource: (() => Scenario) | null;
  private readonly startedMs: number;

  // scenarioSource (optional): read the scenario from outside, e.g. the dev panel.
  constructor(expectedCode: () => string, now: () => number = () => Date.now(), scenarioSource: (() => Scenario) | null = null) {
    this.expectedCode = expectedCode;
    this.now = now;
    this.scenarioSource = scenarioSource;
    this.startedMs = now();
  }

  async latest(): Promise<Prediction | null> {
    const scenario = this.scenarioSource?.() ?? this.scenario;
    if (scenario === 'offline') throw new Error('simulated: pose service offline');
    const seq = Math.floor((this.now() - this.startedMs) / 1000) + 1;
    const expected = this.expectedCode();
    const other = EXERCISE_CODES.find((c) => c !== expected) ?? 'E1';
    const full = 1;
    switch (scenario) {
      case 'correct':
        return { seq, windowSeconds: 3, probs: probsFor(expected, 0.93), visible: true, persons: 1, minJointFraction: full };
      case 'wrong':
        return { seq, windowSeconds: 3, probs: probsFor(other, 0.92), visible: true, persons: 1, minJointFraction: full };
      case 'low_confidence':
        return { seq, windowSeconds: 3, probs: probsFor(other, 0.45), visible: true, persons: 1, minJointFraction: full };
      case 'not_visible':
        return { seq, windowSeconds: 3, probs: null, visible: false, persons: 1, minJointFraction: 0.4 };
      case 'two_people':
        return { seq, windowSeconds: 3, probs: null, visible: false, persons: 2, minJointFraction: full };
    }
  }
}
