// Shared pieces of the live exercise and results screens: where the counts
// come from, counts against the prescription, and the movement-quality status.
// Nothing here measures, scores or tracks anything.

import { CURRENT_PROGRESS_SOURCE, PROGRESS_SOURCE_LABELS, type ProgressSource } from '../execution/exerciseProgress';
import { MOVEMENT_QUALITY } from '../execution/exerciseResults';
import { Icon } from './Icon';

export function SourceTag({ source = CURRENT_PROGRESS_SOURCE }: { source?: ProgressSource }) {
  return (
    <span className="source-tag">
      <Icon name="clipboard" /> {PROGRESS_SOURCE_LABELS[source]}
    </span>
  );
}

// "2 of 2" style figure: done against the therapist's target.
export function Tally({ label, done, target }: { label: string; done: number; target: number }) {
  return (
    <div className="tally">
      <span className="tally-label">{label}</span>
      <span className="tally-value">
        {done} <span className="tally-of">of {target}</span>
      </span>
    </div>
  );
}

// Neutral status card. "live": during the exercise; "result": afterwards.
export function MovementQualityCard({ variant }: { variant: 'live' | 'result' }) {
  const live = variant === 'live';
  return (
    <section className="card quality-card" aria-labelledby={`quality-${variant}`}>
      <h2 id={`quality-${variant}`} className="quality-title">
        <span className="icon-circle icon-circle-sm quality-icon">
          <Icon name="help" />
        </span>
        {live ? 'Movement tracking' : 'Movement quality'}
        <span className="quality-status">{live ? 'Not connected' : MOVEMENT_QUALITY.label}</span>
      </h2>
      <p className="quality-text">
        {live
          ? 'Automatic repetition counting, posture feedback and movement scoring are not available yet.'
          : MOVEMENT_QUALITY.explanation}
      </p>
    </section>
  );
}
