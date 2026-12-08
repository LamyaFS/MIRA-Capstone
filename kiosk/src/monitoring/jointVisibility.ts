export const JOINT_KEYS = [
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
] as const;
export type JointKey = (typeof JOINT_KEYS)[number];

export interface JointVisibility {
  joints: Record<JointKey, boolean | null>;
  personsInView: number | null;
  updatedMs: number;
}

export type VisibilityIssue = 'many_people' | 'nobody' | 'several' | 'one_side' | 'legs' | 'wrists' | 'upper' | 'other' | 'ok';

export const HINT_TEXT: Record<VisibilityIssue, string> = {
  many_people: 'Only one person in front of MIRA, please.',
  nobody: 'Stand in front of MIRA so I can see you.',
  several: 'Make sure your whole body is in view.',
  one_side: 'Move into the middle so I can see your whole body.',
  legs: 'Step back a little so I can see your legs.',
  wrists: 'Keep your hands in view.',
  upper: 'Make sure your upper body is in view.',
  other: 'Make sure your whole body is in view.',
  ok: 'Ready! We can see you.',
};

export const SEVERAL_MISSING = 6;
export const ONE_SIDE_MIN_MISSING = 3;
export const ONE_SIDE_SHARE = 0.8;

export function parseJointVisibility(value: unknown): JointVisibility | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const joints = r.joints;
  if (typeof joints !== 'object' || joints === null || Array.isArray(joints)) return null;
  const j = joints as Record<string, unknown>;
  const out = {} as Record<JointKey, boolean | null>;
  for (const key of JOINT_KEYS) {
    const v = j[key];
    if (v !== true && v !== false && v !== null) return null;
    out[key] = v;
  }
  const persons = r.personsInView;
  if (persons !== null && !(typeof persons === 'number' && Number.isInteger(persons) && persons >= 0 && persons <= 99)) return null;
  if (typeof r.updatedMs !== 'number' || !Number.isFinite(r.updatedMs)) return null;
  return { joints: out, personsInView: persons as number | null, updatedMs: r.updatedMs };
}

export const isFresh = (v: JointVisibility | null, nowMs: number, staleMs: number): v is JointVisibility =>
  v !== null && nowMs - v.updatedMs <= staleMs && v.updatedMs - nowMs <= staleMs;

export function visibilityIssue(v: JointVisibility): VisibilityIssue | null {
  if (v.personsInView === null) return null;
  if (v.personsInView >= 2) return 'many_people';
  if (v.personsInView === 0) return 'nobody';
  if (JOINT_KEYS.some((key) => v.joints[key] === null)) return null;
  const missing = JOINT_KEYS.filter((key) => v.joints[key] === false);
  if (missing.length === 0) return 'ok';
  if (missing.length >= SEVERAL_MISSING) return 'several';
  const left = missing.filter((key) => key.startsWith('left_')).length;
  if (missing.length >= ONE_SIDE_MIN_MISSING && Math.max(left, missing.length - left) / missing.length >= ONE_SIDE_SHARE) {
    return 'one_side';
  }
  const has = (part: string) => missing.some((key) => key.endsWith(part));
  if (has('_knee') || has('_ankle')) return 'legs';
  if (has('_wrist')) return 'wrists';
  if (has('_shoulder') || has('_elbow')) return 'upper';
  return 'other';
}

export interface HintState {
  shown: VisibilityIssue | null;
  candidate: VisibilityIssue | null;
  since: number;
}

export const NO_HINT: HintState = { shown: null, candidate: null, since: 0 };
export const READY_MS = 2000;
export const PREPARE_HINT_MS = 1000;
export const LIVE_HINT_MS = 3000;

export function stepHint(state: HintState, issue: VisibilityIssue | null, nowMs: number, holdMs: number, live = false): HintState {
  if (issue === null) return NO_HINT;
  const s = issue === state.candidate ? state : { ...state, candidate: issue, since: nowMs };
  if (s.shown === issue) return s;
  const needed = issue === 'ok' ? READY_MS : holdMs;
  if (nowMs - s.since < needed) return s;
  return { ...s, shown: live && issue === 'ok' ? null : issue };
}

export const hintText = (state: HintState): string | null => (state.shown ? HINT_TEXT[state.shown] : null);
