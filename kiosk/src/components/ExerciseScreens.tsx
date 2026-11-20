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
  type ProgressSource,
} from '../execution/exerciseProgress';
import { completionValues, prescribedTotalRepetitions } from '../execution/exerciseResults';
import { REST_END_CUES, repetitionCues, setCompleteCues } from '../execution/liveCues';
import { afterSetComplete, formatRest, secondsLeft } from '../execution/restBetweenSets';
import { dose, exerciseTitle } from '../lib/format';
import { instructionSteps } from '../lib/videoMedia';
import { SET_COMPLETE_TEXT } from '../monitoring/cameraReps';
import type { SetScoreResult } from '../monitoring/setScoring';
import { useActivityMonitor } from '../monitoring/useActivityMonitor';
import { useCameraReps } from '../monitoring/useCameraReps';
import type { KioskSessionExercise } from '../types';
import { browserSpeechEngine, buildSpokenSegments, SpokenGuidanceController } from '../speech/spokenGuidance';
import { useSpokenGuidance } from '../speech/useSpokenGuidance';
import { DoseTiles } from './DoseTiles';
import { ExerciseImage } from './ExerciseImage';
import { ExerciseVideo } from './ExerciseVideo';
import { Icon } from './Icon';
import { MonitorDebugOverlay } from './MonitorDebugOverlay';
import { MonitorDevPanel } from './MonitorDevPanel';
import { MonitorNotice } from './MonitorNotice';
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
  mode = 'manual',
  showUndo = false,
}: {
  progress: ExerciseProgress;
  dispatch: (event: ProgressEvent) => void;
  busy: boolean;
  onCompleteExercise: () => void;
  // 'camera': the camera counts; the buttons only correct it (-1 / +1).
  mode?: 'manual' | 'camera';
  showUndo?: boolean; // offer -1 (camera counting enabled)
}) {
  const done = allSetsDone(progress);
  const reached = setTargetReached(progress);
  return (
    <section className="dev-controls" aria-label={mode === 'camera' ? 'Camera count corrections' : 'Development controls'}>
      <p className="dev-label">{mode === 'camera' ? 'COUNTED BY CAMERA · TAP TO CORRECT' : 'DEVELOPMENT CONTROLS'}</p>
      {!done && reached && mode === 'camera' ? (
        <p className="set-complete-prompt" role="status">
          {SET_COMPLETE_TEXT}
        </p>
      ) : null}
      <div className="dev-buttons">
        {!done && showUndo ? (
          <button
            className="btn btn-outline"
            onClick={() => dispatch({ type: 'repetition_undo' })}
            disabled={busy || progress.repetitionsInSet === 0}
            aria-label="Remove one repetition"
          >
            −1
          </button>
        ) : null}
        {!done && !reached ? (
          <button
            className={mode === 'camera' ? 'btn btn-outline' : 'btn btn-primary'}
            onClick={() => dispatch({ type: 'repetition' })}
            disabled={busy}
            aria-label={mode === 'camera' ? 'Add one repetition' : undefined}
          >
            {mode === 'camera' ? '+1' : '+ Repetition'}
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
  // Movement-quality scoring (VITE_MIRA_SCORING_ENABLED): called after each
  // Complete Set with the set's time span; the runner scores it in the background.
  onSetComplete?: (setNumber: number, startMs: number, endMs: number) => void;
  lastSetScore?: SetScoreResult | null; // debug overlay only (testing)
  // `source` is shown on the results screen only; it is never sent to the server.
  onComplete: (values: { setsCompleted: number; repetitionsCompleted: number }, source: ProgressSource) => void;
}

export function ExecuteScreen({
  exercise,
  index,
  total,
  busy,
  error,
  onComplete,
  onSkip,
  onEnd,
  onSetComplete,
  lastSetScore = null,
}: ExecuteProps) {
  const [progress, dispatch] = useReducer(
    progressReducer,
    initialProgress(exercise.prescribedSets, exercise.prescribedRepetitions),
  );
  const done = allSetsDone(progress);
  const reached = setTargetReached(progress);
  const displaySet = Math.min(progress.currentSet, progress.prescribedSets);

  // Rest between sets (therapist-set, 0 = none). Display and speech only: it
  // never changes counts, results or the session.
  const [rest, setRest] = useState<{ endsAtMs: number } | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const resting = rest !== null;

  // Wrong-exercise reminder (off unless VITE_MIRA_MONITOR_ENABLED=true). Display
  // only: it never changes counts, results or the session. Paused during the
  // rest, so standing still between sets never triggers a reminder.
  const monitor = useActivityMonitor(exercise, { paused: resting });

  // ONE speech controller for every live cue: rest, "Next set", the spoken
  // count and the set-complete prompt (two controllers would cut each other off).
  const [cues] = useState(() => new SpokenGuidanceController(browserSpeechEngine(), () => undefined));
  useEffect(() => () => cues.stop(), [cues]); // leaving the screen silences the cues

  // Camera repetition counting (off unless VITE_MIRA_REP_COUNTING_ENABLED=true).
  // Camera counts go through the same progress events as the taps (so the
  // prescription cap applies); -1 / +1 correct them and are never spoken.
  // Counting happens only INSIDE a set: never during the rest (after Complete
  // Set the progress model is already on the next set).
  const progressRef = useRef(progress);
  const promptedSetRef = useRef<number | null>(null);
  const spokenRef = useRef(false);
  const [usedCamera, setUsedCamera] = useState(false);
  const [corrected, setCorrected] = useState(false);
  useEffect(() => {
    progressRef.current = progress;
  });

  const camera = useCameraReps(exercise, !done && !reached && !resting, (n) => {
    const before = progressRef.current;
    let next = before;
    for (let i = 0; i < n; i++) next = progressReducer(next, { type: 'repetition' });
    const added = next.totalRepetitions - before.totalRepetitions;
    if (added <= 0) return;
    for (let i = 0; i < added; i++) dispatch({ type: 'repetition' });
    progressRef.current = next;
    setUsedCamera(true);
    const said = repetitionCues(next, spokenRef.current);
    if (said.prompted) promptedSetRef.current = next.currentSet;
    if (said.cues.length > 0) cues.speak(said.cues);
  });
  useEffect(() => {
    spokenRef.current = camera.spokenCount;
  });

  // Target reached by a correction or by hand: prompt once per set.
  useEffect(() => {
    if (!camera.enabled || done || !reached || promptedSetRef.current === progress.currentSet) return;
    promptedSetRef.current = progress.currentSet;
    cues.speak([SET_COMPLETE_TEXT]);
  }, [camera.enabled, done, reached, progress.currentSet, cues]);

  // Set boundaries for movement-quality scoring: a set runs from the start of
  // the live screen (set 1) or the END OF THE REST (later sets) to its Complete
  // Set tap. The rest is never part of a set.
  const setStartRef = useRef(0);
  useEffect(() => {
    setStartRef.current = Date.now();
  }, []);

  const handleEvent = (event: ProgressEvent) => {
    const next = progressReducer(progress, event);
    if (next === progress) return; // not accepted: nothing happens
    if (camera.enabled && (event.type === 'repetition' || event.type === 'repetition_undo')) setCorrected(true);
    dispatch(event);
    if (event.type !== 'set_complete') return;
    const now = Date.now();
    onSetComplete?.(progress.currentSet, setStartRef.current, now); // scored in the background, during the rest
    setStartRef.current = now; // replaced by the end of the rest when there is one
    camera.rebaseline(); // the next set counts from its own start
    const after = afterSetComplete(next, exercise.prescribedRestSeconds);
    if (after.kind === 'rest') {
      setNowMs(now);
      setRest({ endsAtMs: now + after.seconds * 1000 });
    }
    const said = setCompleteCues(after);
    if (said.length > 0) cues.speak(said);
  };
  const countSource: ProgressSource = usedCamera ? (corrected ? 'camera-corrected' : 'camera') : 'manual-development';
  const liveSource: ProgressSource = camera.source === 'camera' ? (corrected ? 'camera-corrected' : 'camera') : countSource;

  const endRest = useCallback(() => {
    setRest(null);
    setStartRef.current = Date.now(); // the next set starts now (scoring boundary)
    cues.speak([...REST_END_CUES]);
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
      <MonitorNotice text={monitor.notice} />
      {import.meta.env.DEV && monitor.simulation ? (
        <MonitorDevPanel simulation={monitor.simulation} status={monitor.status} />
      ) : null}
      {import.meta.env.VITE_MIRA_MONITOR_DEBUG === 'true' && (monitor.debug || camera.debug || lastSetScore) ? (
        <MonitorDebugOverlay debug={monitor.debug} reps={camera.debug} cameraSource={camera.source} score={lastSetScore} />
      ) : null}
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
            <SourceTag source={liveSource} />
          </div>
          {camera.enabled && camera.source === 'manual' && !done && !rest ? (
            <p className="camera-fallback" role="status">
              Camera count not available right now: count by hand.
            </p>
          ) : null}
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
              onCompleteExercise={() => onComplete(completionValues(progress), countSource)}
              mode={camera.source === 'camera' ? 'camera' : 'manual'}
              showUndo={camera.enabled}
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
