// Exercise preparation and execution screens. They render progress and call
// back to the SessionRunner; they never talk to the backend themselves.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import {
  allSetsDone,
  initialProgress,
  progressReducer,
  setTargetReached,
  type ExerciseProgress,
  type ProgressEvent,
} from '../execution/exerciseProgress';
import { completionValues, prescribedTotalRepetitions } from '../execution/exerciseResults';
import { afterSetComplete, formatRest, NEXT_SET_CUE, restCue, secondsLeft } from '../execution/restBetweenSets';
import { dose, exerciseTitle } from '../lib/format';
import { instructionSteps } from '../lib/videoMedia';
import type { KioskSessionExercise } from '../types';
import { browserSpeechEngine, buildSpokenSegments, SpokenGuidanceController } from '../speech/spokenGuidance';
import { useSpokenGuidance } from '../speech/useSpokenGuidance';
import { DoseTiles } from './DoseTiles';
import { ExerciseImage } from './ExerciseImage';
import { ExerciseVideo } from './ExerciseVideo';
import { Icon } from './Icon';
import { MovementQualityCard, SourceTag, Tally } from './ProgressParts';
import { SpokenGuidance } from './SpokenGuidance';

interface Position {
  index: number; // 1-based position in the session
  total: number;
}

interface SecondaryActions {
  busy: boolean;
  onSkip: () => void;
  onEnd: () => void;
}

// ---------------------------------------------------------------------------
// Preparation
// ---------------------------------------------------------------------------

// True while a scrollable element has content below its visible area.
function useMoreBelow<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () => setMore(element.scrollHeight - element.scrollTop - element.clientHeight > 4);
    // The observer also fires once on observe(), giving the initial value.
    const observer = new ResizeObserver(check);
    observer.observe(element);
    element.addEventListener('scroll', check, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', check);
    };
  }, []);
  return [ref, more] as const;
}

interface PrepareProps extends Position, SecondaryActions {
  exercise: KioskSessionExercise;
  error: string | null;
  onBegin: () => void;
  onBackToPlan: () => void;
}

export function PrepareScreen({ exercise, index, total, busy, error, onBegin, onSkip, onBackToPlan }: PrepareProps) {
  const resuming = exercise.status === 'active';
  const steps = instructionSteps(exercise.instructions);
  // Spoken guidance: existing name, dose and instructions only; off until Play Audio.
  const segments = useMemo(() => buildSpokenSegments(exercise), [exercise]);
  const speech = useSpokenGuidance(segments);
  const [scrollRef, moreBelow] = useMoreBelow<HTMLDivElement>();
  // Any navigation action silences guidance first (unmount also stops it).
  const withSilence = (action: () => void) => () => {
    speech.stop();
    action();
  };
  return (
    <main className="screen prep">
      <header className="prep-head">
        <button className="btn btn-outline btn-sm" onClick={withSilence(onBackToPlan)} disabled={busy}>
          <Icon name="arrowLeft" /> Back to Plan
        </button>
        <div>
          <p className="exercise-count">
            Exercise {index} of {total}
          </p>
          <h1 className="exercise-heading exercise-heading-lg">
            {exerciseTitle(exercise)}
          </h1>
        </div>
      </header>

      <section className="prep-media" aria-label="Demonstration">
        {/* Keyed by code: each exercise starts with fresh playback state. */}
        <ExerciseVideo key={exercise.code} code={exercise.code} name={exerciseTitle(exercise)} />
      </section>

      <section className="card prep-info" aria-label={`${exerciseTitle(exercise)}: ${dose(exercise)}`}>
        <DoseTiles exercise={exercise} />
        <div ref={scrollRef} className={`prep-scroll ${moreBelow ? 'prep-scroll-more' : ''}`}>
          {steps.length > 0 ? (
            <>
              <h2 className="card-heading">Instructions</h2>
              <ol className="steps">
                {steps.map((step, i) => (
                  <li key={i} className="step">
                    {step}
                  </li>
                ))}
              </ol>
            </>
          ) : exercise.description ? (
            <p className="body-text">{exercise.description}</p>
          ) : null}
          {exercise.prescribedInstructions ? (
            <aside className="therapist-note" aria-label="From your therapist">
              <h3 className="therapist-note-title">From your therapist</h3>
              <p className="body-text">{exercise.prescribedInstructions}</p>
            </aside>
          ) : null}
        </div>
        {/* Reads aloud the name, dose and these steps (off until Play Audio). */}
        <SpokenGuidance
          supported={speech.supported}
          hasContent={speech.hasContent}
          speaking={speech.speaking}
          unavailable={speech.unavailable}
          onListen={speech.listen}
          onStop={speech.stop}
        />
      </section>

      <footer className="action-bar">
        {error ? (
          <p className="message message-error action-bar-error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="btn btn-outline btn-lg action-secondary" onClick={withSilence(onSkip)} disabled={busy}>
          <Icon name="skip" /> Skip Exercise
        </button>
        <button className="btn btn-primary btn-lg action-primary" onClick={withSilence(onBegin)} disabled={busy}>
          {busy ? 'Please wait…' : resuming ? 'Resume Exercise' : 'I’m Ready — Start Exercise'} <Icon name="arrowRight" />
        </button>
      </footer>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Execution (Phase 3A: DEVELOPMENT / manual progress source)
// ---------------------------------------------------------------------------

// TEMPORARY INTEGRATION TOOL: on-screen buttons that emit ProgressEvents.
// Replaced in Phase 3B by the pose/ML pipeline emitting the same events.
// Nothing here claims that movement was detected automatically.
function DevProgressControls({
  progress,
  dispatch,
  busy,
  onCompleteExercise,
}: {
  progress: ExerciseProgress;
  dispatch: (event: ProgressEvent) => void;
  busy: boolean;
  onCompleteExercise: () => void;
}) {
  const done = allSetsDone(progress);
  const reached = setTargetReached(progress);
  return (
    <section className="dev-controls" aria-label="Development controls">
      <p className="dev-label">DEVELOPMENT CONTROLS</p>
      <div className="dev-buttons">
        {!done && !reached ? (
          <button className="btn btn-primary" onClick={() => dispatch({ type: 'repetition' })} disabled={busy}>
            + Repetition
          </button>
        ) : null}
        {!done && reached ? (
          <button className="btn btn-primary" onClick={() => dispatch({ type: 'set_complete' })} disabled={busy}>
            Complete Set
          </button>
        ) : null}
        {done ? (
          <button className="btn btn-success" onClick={onCompleteExercise} disabled={busy}>
            {busy ? 'Saving…' : 'Complete Exercise'}
          </button>
        ) : null}
      </div>
    </section>
  );
}

interface ExecuteProps extends Position, SecondaryActions {
  exercise: KioskSessionExercise;
  error: string | null;
  onComplete: (values: { setsCompleted: number; repetitionsCompleted: number }) => void;
}

export function ExecuteScreen({ exercise, index, total, busy, error, onComplete, onSkip, onEnd }: ExecuteProps) {
  const [progress, dispatch] = useReducer(
    progressReducer,
    initialProgress(exercise.prescribedSets, exercise.prescribedRepetitions),
  );
  const done = allSetsDone(progress);
  const displaySet = Math.min(progress.currentSet, progress.prescribedSets);

  // Rest between sets (therapist-set, 0 = none). Display and speech only: it
  // never changes counts, results or the session.
  const [rest, setRest] = useState<{ endsAtMs: number } | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [cues] = useState(() => new SpokenGuidanceController(browserSpeechEngine(), () => undefined));
  useEffect(() => () => cues.stop(), [cues]); // leaving the screen silences the cues

  const handleEvent = (event: ProgressEvent) => {
    const next = progressReducer(progress, event);
    if (next === progress) return;
    dispatch(event);
    if (event.type !== 'set_complete') return;
    const after = afterSetComplete(next, exercise.prescribedRestSeconds);
    if (after.kind === 'rest') {
      const now = Date.now();
      setNowMs(now);
      setRest({ endsAtMs: now + after.seconds * 1000 });
      cues.speak([restCue(after.seconds)]);
    } else if (after.kind === 'next-set') {
      cues.speak([NEXT_SET_CUE]);
    }
  };

  const endRest = useCallback(() => {
    setRest(null);
    cues.speak([NEXT_SET_CUE]);
  }, [cues]);

  useEffect(() => {
    if (!rest) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= rest.endsAtMs) endRest();
    }, 250);
    return () => window.clearInterval(timer);
  }, [rest, endRest]);

  const restLeft = rest ? secondsLeft(rest.endsAtMs, nowMs) : 0;
  const restUnit = restLeft >= 60 ? 'left' : restLeft === 1 ? 'second left' : 'seconds left';

  return (
    <main className="screen exec">
      <header className="exec-head">
        <p className="exercise-count">
          Exercise {index} of {total}
        </p>
        <h1 className="exercise-heading exercise-heading-lg">
          {exerciseTitle(exercise)}
        </h1>
      </header>
      <div className="card exec-media">
        <ExerciseImage code={exercise.code} className="exec-image" />
      </div>
      <div className="exec-side">
        <section className="card exec-progress" aria-labelledby="exec-progress-title">
          <div className="exec-progress-head">
            <h2 id="exec-progress-title" className="exec-set">
              {done
                ? 'All sets complete'
                : rest
                  ? `Rest before set ${displaySet} of ${progress.prescribedSets}`
                  : `Set ${displaySet} of ${progress.prescribedSets}`}
            </h2>
            <SourceTag />
          </div>
          {/* The therapist's sets, repetitions and rest define the exercise. */}
          {rest ? (
            <div className="exec-current exec-rest" role="timer" aria-live="polite">
              <span className="exec-rest-label">Rest</span>
              <span className="counter-big">{formatRest(restLeft)}</span>
              <span className="counter-label">{restUnit}</span>
              <button className="btn btn-primary btn-lg exec-rest-skip" onClick={endRest} disabled={busy}>
                Skip rest <Icon name="arrowRight" />
              </button>
            </div>
          ) : (
            <div className="exec-current" aria-live="polite">
              <span className="counter-big">
                {done ? progress.prescribedRepetitions : progress.repetitionsInSet}{' '}
                <span className="counter-of">of {progress.prescribedRepetitions}</span>
              </span>
              <span className="counter-label">repetitions this set</span>
            </div>
          )}
          <div className="tallies">
            <Tally label="Sets completed" done={progress.setsCompleted} target={progress.prescribedSets} />
            <Tally
              label="Total repetitions"
              done={progress.totalRepetitions}
              target={prescribedTotalRepetitions(progress.prescribedSets, progress.prescribedRepetitions)}
            />
          </div>
          {rest ? null : (
            <DevProgressControls
              progress={progress}
              dispatch={handleEvent}
              busy={busy}
              onCompleteExercise={() => onComplete(completionValues(progress))}
            />
          )}
        </section>
        <MovementQualityCard variant="live" />
      </div>
      <footer className="action-bar">
        {error ? (
          <p className="message message-error action-bar-error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="btn btn-outline btn-lg action-secondary" onClick={onSkip} disabled={busy}>
          <Icon name="skip" /> Skip Exercise
        </button>
        <button className="btn btn-outline btn-lg action-secondary" onClick={onEnd} disabled={busy}>
          <Icon name="xCircle" /> End Session
        </button>
      </footer>
    </main>
  );
}
