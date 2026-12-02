import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react';

import { readVoiceConfig } from './client.ts';
import type { VoiceCommandId } from './match.ts';

export interface VoiceCommand {
  id: VoiceCommandId;
  run: () => void;
  enabled?: boolean;
  confirm?: string;
}

export interface Entry {
  commands: VoiceCommand[];
  exclusive: boolean;
}

export interface Registry {
  nextKey: () => number;
  set: (key: number, entry: Entry) => void;
  remove: (key: number) => void;
}

export const VoiceContext = createContext<Registry | null>(null);

export function voiceSettings() {
  return readVoiceConfig({ enabled: import.meta.env.VITE_MIRA_VOICE_ENABLED, url: import.meta.env.VITE_MIRA_VOICE_URL });
}

export function activeCommands(entries: Iterable<Entry>): VoiceCommand[] {
  const list = [...entries];
  const pool = list.some((entry) => entry.exclusive) ? list.filter((entry) => entry.exclusive) : list;
  return pool.flatMap((entry) => entry.commands.filter((command) => command.enabled !== false));
}

export function useVoiceCommands(commands: VoiceCommand[], options: { exclusive?: boolean } = {}) {
  const registry = useContext(VoiceContext);
  const key = useRef<number | null>(null);
  const exclusive = options.exclusive === true;
  useLayoutEffect(() => {
    if (!registry) return;
    if (key.current === null) key.current = registry.nextKey();
    registry.set(key.current, { commands, exclusive });
  });
  useEffect(
    () => () => {
      if (registry && key.current !== null) registry.remove(key.current);
      key.current = null;
    },
    [registry],
  );
}
