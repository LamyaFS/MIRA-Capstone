// Prediction feed contract v1 (docs/activity-monitor.md), parsed strictly.
// Anything unexpected is treated as "no reliable prediction"; the kiosk never
// reads or keeps coordinates (the feed does not send any).

export const EXERCISE_CODES = ['E1', 'E2', 'E3', 'E4', 'E5'] as const;

export type MirrorCheck = 'pending' | 'passed' | 'failed';

export interface Prediction {
  seq: number;
  windowSeconds: number;
  probs: number[] | null; // null: the service saw no clear single person
  visible: boolean;
  persons: number;
  minJointFraction: number; // the least-seen of the 12 joints in this window
  motion: number; // torso lengths per second (how much the person moves)
  mirrorCheck: MirrorCheck; // predictions are acted on only once "passed"
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function parsePrediction(value: unknown): Prediction | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || !isNumber(record.seq) || !isNumber(record.windowSeconds)) return null;
  const labels = record.labels;
  if (!Array.isArray(labels) || labels.length !== 5 || labels.some((l, i) => l !== EXERCISE_CODES[i])) return null;
  const visibility = record.visibility as Record<string, unknown> | undefined;
  if (typeof visibility !== 'object' || visibility === null) return null;
  const fractions = visibility.jointFractions;
  if (typeof fractions !== 'object' || fractions === null) return null;
  const values = Object.values(fractions as Record<string, unknown>);
  if (values.length !== 12 || !values.every(isNumber)) return null;
  let probs: number[] | null = null;
  if (record.probs !== null) {
    if (!Array.isArray(record.probs) || record.probs.length !== 5 || !record.probs.every((p) => isNumber(p) && p >= 0 && p <= 1)) {
      return null;
    }
    probs = record.probs as number[];
  }
  return {
    seq: record.seq,
    windowSeconds: record.windowSeconds,
    probs,
    visible: visibility.visible === true,
    persons: isNumber(visibility.persons) ? visibility.persons : 0,
    minJointFraction: Math.min(...(values as number[])),
    motion: isNumber(record.motion) ? record.motion : 0, // missing = not moving (gated)
    // Anything but an explicit "passed" (or "failed") is still pending.
    mirrorCheck: record.mirrorCheck === 'passed' || record.mirrorCheck === 'failed' ? record.mirrorCheck : 'pending',
  };
}
