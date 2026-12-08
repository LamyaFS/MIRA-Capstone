import { useEffect, useRef, useState } from 'react';

import type { MonitorConfig } from './config';
import { monitorConfig } from './env';
import { createHttpFeed } from './feed';
import {
  hintText,
  isFresh,
  NO_HINT,
  stepHint,
  visibilityIssue,
  type HintState,
  type JointVisibility,
} from './jointVisibility';

const POLL_MS = 300;

export interface JointVisibilityView {
  enabled: boolean;
  visibility: JointVisibility | null;
  hint: string | null;
  ready: boolean;
}

const HIDDEN: JointVisibilityView = { enabled: false, visibility: null, hint: null, ready: false };

export function useJointVisibility(active: boolean, holdMs: number, live = false, configOverride?: MonitorConfig): JointVisibilityView {
  const [config] = useState(() => configOverride ?? monitorConfig());
  const enabled = config.jointVisibility;
  const [feed] = useState(() => (enabled ? createHttpFeed(config.feedUrl) : null));
  const hintRef = useRef<HintState>(NO_HINT);
  const [view, setView] = useState<JointVisibilityView>({ ...HIDDEN, enabled });

  useEffect(() => {
    if (!enabled || !feed || !active) return;
    let stopped = false;
    let inFlight = false;
    const timer = window.setInterval(() => {
      if (inFlight) return;
      inFlight = true;
      feed
        .latest()
        .then((prediction) => prediction?.jointVisibility ?? null)
        .catch(() => null)
        .then((visibility) => {
          if (stopped) return;
          const now = Date.now();
          if (!isFresh(visibility, now, config.staleMs)) {
            hintRef.current = NO_HINT;
            setView({ ...HIDDEN, enabled });
            return;
          }
          hintRef.current = stepHint(hintRef.current, visibilityIssue(visibility), now, holdMs, live);
          setView({ enabled, visibility, hint: hintText(hintRef.current), ready: hintRef.current.shown === 'ok' });
        })
        .finally(() => {
          inFlight = false;
        });
    }, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      hintRef.current = NO_HINT;
      setView({ ...HIDDEN, enabled });
    };
  }, [enabled, feed, active, holdMs, live, config.staleMs]);

  return view;
}
