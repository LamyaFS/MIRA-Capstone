// TESTING ONLY: shows what the activity model sees on the live exercise screen
// (VITE_MIRA_MONITOR_DEBUG=true, off by default). Labels and numbers only: the
// feed never carries coordinates or images. Rendered only behind a build-time
// check of that flag, so builds without it do not contain this component.

import { createPortal } from 'react-dom';

import type { UncertainReason } from '../monitoring/engine';
import { topLabel } from '../monitoring/engine';
import { EXERCISE_CODES } from '../monitoring/types';
import type { MonitorDebug } from '../monitoring/useActivityMonitor';

// MIRA exercise names (public.exercises), for reading the overlay at a distance.
const NAMES: Record<string, string> = {
  E1: 'Arm Lift',
  E2: 'Lateral Trunk Tilt',
  E3: 'Trunk Rotation',
  E4: 'Pelvic Rotation',
  E5: 'Squat',
};

const REASON: Record<UncertainReason, string> = {
  no_person: 'no person',
  two_people: 'more than one person',
  joints_missing: 'joints not seen often enough',
  not_moving: 'not moving (movement gate)',
  low_confidence: 'confidence below threshold',
};

const STATUS: Record<MonitorDebug['status'], string> = {
  waiting: 'WAITING (no new windows)',
  setup: 'SETUP (mirror check not passed)',
  uncertain: 'UNCERTAIN (window does not count)',
  matching: 'MATCH',
  mismatch: 'MISMATCH',
};

const pct = (value: number) => `${Math.round(value * 100)}%`;

export function MonitorDebugOverlay({ debug }: { debug: MonitorDebug }) {
  const p = debug.prediction;
  const top = p?.probs ? topLabel(p.probs) : null;
  return createPortal(
    <aside className="monitor-debug" aria-label="Activity monitor debug (testing only)">
      <strong>TEST · activity monitor</strong>
      <span>
        Assigned: {debug.expectedCode} {NAMES[debug.expectedCode] ?? ''}
      </span>
      <span className="monitor-debug-big">
        Model: {top ? `${top.code} ${NAMES[top.code] ?? ''} · ${pct(top.confidence)}` : '—'}
      </span>
      {p?.probs ? (
        <span className="monitor-debug-probs">
          {EXERCISE_CODES.map((code, i) => `${code} ${pct(p.probs?.[i] ?? 0)}`).join('   ')}
        </span>
      ) : null}
      <span>Status: {STATUS[debug.status]}</span>
      {debug.reason ? <span>Why: {REASON[debug.reason]}</span> : null}
      {p ? (
        <span>
          Motion {p.motion.toFixed(2)} · persons {p.persons} · joints {pct(p.minJointFraction)} · mirror {p.mirrorCheck}
        </span>
      ) : (
        <span>No window received yet</span>
      )}
      <span>
        Window {p ? `${p.windowSeconds} s #${p.seq}` : '—'} · age {debug.ageMs === null ? '—' : `${(debug.ageMs / 1000).toFixed(1)} s`}{' '}
        · streak {debug.streakWindows} · reminders {debug.reminders}
      </span>
    </aside>,
    document.body,
  );
}
