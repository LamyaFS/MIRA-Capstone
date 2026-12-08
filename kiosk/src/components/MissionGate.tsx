import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
  AGENT_MISSING_AFTER,
  MISSION_POLL_MS,
  missionScreen,
  missionStatus,
  startHere,
  startMission,
  type MissionConfig,
  type MissionStatus,
} from '../robot/mission';
import { StatusView } from './StatusView';

interface Props {
  config: MissionConfig;
  sessionId: string;
  children: ReactNode;
}

export function MissionGate({ config, sessionId, children }: Props) {
  const [status, setStatus] = useState<MissionStatus | null>(null);
  const [ready, setReady] = useState(!config.enabled);
  const [asking, setAsking] = useState(false);
  const misses = useRef(0);

  useEffect(() => {
    if (ready) return;
    let active = true;
    let timer: number | undefined;
    const check = async (first: boolean) => {
      const next = first ? await startMission(config.url, sessionId) : await missionStatus(config.url);
      if (!active) return;
      if (next === null) {
        misses.current += 1;
        if (misses.current >= AGENT_MISSING_AFTER) {
          setReady(true);
          return;
        }
      } else {
        misses.current = 0;
        setStatus(next);
        if (next.sessionId === sessionId && next.state === 'session') {
          setReady(true);
          return;
        }
      }
      timer = window.setTimeout(() => void check(next === null && first), MISSION_POLL_MS);
    };
    void check(true);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [config.url, sessionId, ready]);

  if (ready) return <>{children}</>;
  const screen = missionScreen(status, sessionId);
  if (screen === null) return <>{children}</>;

  const here = async () => {
    setAsking(true);
    const next = await startHere(config.url, sessionId);
    if (next) setStatus(next);
    setAsking(false);
  };

  return (
    <StatusView title={screen.title} message={screen.message} busy={screen.busy || asking} tone={screen.tone}>
      {screen.offerHere ? (
        <button className="btn btn-primary btn-lg" disabled={asking} onClick={() => void here()}>
          Start the session here
        </button>
      ) : null}
    </StatusView>
  );
}
