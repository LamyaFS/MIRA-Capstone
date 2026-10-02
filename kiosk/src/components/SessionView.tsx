// Active session overview after pairing. Exercise execution is NOT implemented
// in Phase 3A: "Begin Rehabilitation" is intentionally disabled.

import { useState } from 'react';

import { exerciseImage } from '../lib/exerciseMedia';
import type { KioskSession, KioskSessionExercise } from '../types';

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function ExerciseCard({ exercise }: { exercise: KioskSessionExercise }) {
  const [failed, setFailed] = useState(false);
  const image = exerciseImage(exercise.code);
  return (
    <article className="exercise">
      {image && !failed ? (
        <img src={image} alt="" onError={() => setFailed(true)} />
      ) : (
        <div className="placeholder" aria-hidden>
          ●
        </div>
      )}
      <div>
        <h3>
          {exercise.sequenceNumber}. {exercise.name}
        </h3>
        <div className="dose">
          {plural(exercise.prescribedSets, 'set', 'sets')} × {plural(exercise.prescribedRepetitions, 'rep', 'reps')}
        </div>
        {exercise.prescribedInstructions ? <div className="note">{exercise.prescribedInstructions}</div> : null}
      </div>
    </article>
  );
}

export function SessionView({ session }: { session: KioskSession }) {
  return (
    <main className="screen">
      <section className="session">
        <div className="session-header">
          <div>
            <h1 className="title">Session Connected</h1>
            <p className="subtitle">Patient: {session.patientDisplayName}</p>
          </div>
          <span className="badge">Active</span>
        </div>

        <h2 className="subtitle" style={{ textAlign: 'left', margin: 0 }}>
          Today&apos;s Exercises
        </h2>
        <div className="exercise-grid">
          {session.exercises.map((exercise) => (
            <ExerciseCard key={exercise.sequenceNumber} exercise={exercise} />
          ))}
        </div>

        <div className="session-footer">
          <button className="btn btn-primary" disabled>
            Begin Rehabilitation
          </button>
          <p className="message message-info">Exercise guidance will be enabled in the next phase.</p>
        </div>
      </section>
    </main>
  );
}
