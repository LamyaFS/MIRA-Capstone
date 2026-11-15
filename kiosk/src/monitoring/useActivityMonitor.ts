// Runs the wrong-exercise monitor on the live exercise screen.
// * Does nothing at all unless VITE_MIRA_MONITOR_ENABLED=true (no polling,
//   no notice, no speech).
// * Polls the local feed every 500 ms, runs the engine, and on a reminder shows
//   the notice and speaks it with the existing on-device speech controller.
// * The exercise screen is created anew for each exercise, so every exercise
//   starts with a fresh engine; leaving the screen stops polling and speech.

import { useEffect, useRef, useState } from 'react';

import { browserSpeechEngine, SpokenGuidanceController } from '../speech/spokenGuidance';
import type { MonitorConfig } from './config';
import { INITIAL_STATE, reminderText, step, type MonitorState, type MonitorStatus } from './engine';
import { monitorConfig } from './env';
import { createHttpFeed, type PredictionFeed } from './feed';
import type { Scenario } from './simulatedFeed';

const POLL_MS = 500;

export interface SimulationControls {
  scenario: Scenario;
  setScenario: (scenario: Scenario) => void;
}

export interface ActivityMonitor {
  status: MonitorStatus | 'off';
  notice: string | null; // text of the reminder banner while it is showing
  simulation: SimulationControls | null; // development builds with the simulated feed only
}

interface ExerciseRef {
  code: string;
  name: string;
}

export function useActivityMonitor(exercise: ExerciseRef, configOverride?: MonitorConfig): ActivityMonitor {
  const [config] = useState(() => configOverride ?? monitorConfig());
  const useSimulation = import.meta.env.DEV && config.enabled && config.simulated;
  // Production / real feed: created once. Simulation: loaded lazily below (development only).
  const [feed, setFeed] = useState<PredictionFeed | null>(() =>
    config.enabled && !useSimulation ? createHttpFeed(config.feedUrl) : null,
  );
  const [state, setState] = useState<MonitorState>(INITIAL_STATE);
  const [scenario, setScenarioState] = useState<Scenario>('correct');
  const scenarioRef = useRef<Scenario>('correct'); // read by the simulated feed
  const [speech] = useState(() => new SpokenGuidanceController(browserSpeechEngine(), () => undefined));
  const stateRef = useRef<MonitorState>(INITIAL_STATE);

  useEffect(() => {
    if (!useSimulation) return;
    let active = true;
    void import('./simulatedFeed').then(({ SimulatedFeed }) => {
      if (active) setFeed(new SimulatedFeed(() => exercise.code, () => Date.now(), () => scenarioRef.current));
    });
    return () => {
      active = false;
    };
  }, [useSimulation, exercise.code]);

  useEffect(() => {
    if (!config.enabled || !feed) return;
    let inFlight = false;
    const apply = (result: { state: MonitorState; remind: boolean }) => {
      stateRef.current = result.state;
      setState(result.state);
      if (result.remind) speech.speak([reminderText(exercise.name)]);
    };
    const timer = window.setInterval(() => {
      apply(step(stateRef.current, { type: 'tick', atMs: Date.now() }, config, exercise.code));
      if (inFlight) return;
      inFlight = true;
      feed
        .latest()
        .then((prediction) => {
          if (prediction) {
            apply(step(stateRef.current, { type: 'prediction', atMs: Date.now(), prediction }, config, exercise.code));
          }
        })
        .catch(() => undefined) // unreachable: the next tick marks the monitor as waiting
        .finally(() => {
          inFlight = false;
        });
    }, POLL_MS);
    return () => {
      window.clearInterval(timer);
      speech.stop();
    };
  }, [config, feed, exercise.code, exercise.name, speech]);

  if (!config.enabled) return { status: 'off', notice: null, simulation: null };

  const simulation: SimulationControls | null =
    import.meta.env.DEV && feed?.kind === 'simulated'
      ? {
          scenario,
          setScenario: (next) => {
            scenarioRef.current = next;
            setScenarioState(next);
          },
        }
      : null;

  return {
    status: state.status,
    notice: state.noticeSinceMs !== null ? reminderText(exercise.name) : null,
    simulation,
  };
}
