import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Icon } from '../components/Icon';
import { browserSpeechEngine } from '../speech/spokenGuidance';
import { overlapsOwnSpeech, pollVoice, type HeardEvent } from './client';
import { matchCommand } from './match';
import { activeCommands, VoiceContext, voiceSettings, type Entry, type Registry } from './registry';

const POLL_MS = 400;
const OFFLINE_RETRY_MS = 3000;
const SPEECH_CHECK_MS = 150;
const CONFIRM_TIMEOUT_MS = 10_000;
const TOAST_MS = 3000;

type Toast = { text: string; matched: boolean; at: number };

export function VoiceProvider({ children }: { children: ReactNode }) {
  const [config] = useState(voiceSettings);
  const entries = useRef(new Map<number, Entry>());
  const counter = useRef(0);
  const lastSpeech = useRef(0);
  const confirmTimer = useRef<number | null>(null);
  const [online, setOnline] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [registry] = useState<Registry>(() => ({
    nextKey: () => ++counter.current,
    set: (key, entry) => {
      entries.current.set(key, entry);
    },
    remove: (key) => {
      entries.current.delete(key);
    },
  }));

  useEffect(() => {
    if (!config.enabled) return;
    const timer = window.setInterval(() => {
      if (window.speechSynthesis?.speaking) lastSpeech.current = Date.now();
    }, SPEECH_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [config.enabled]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!config.enabled) return;
    const engine = browserSpeechEngine();
    const clearConfirm = () => {
      if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current);
      confirmTimer.current = null;
    };
    const armConfirm = () => {
      clearConfirm();
      confirmTimer.current = window.setTimeout(() => {
        confirmTimer.current = null;
        activeCommands(entries.current.values()).find((command) => command.id === 'no')?.run();
      }, CONFIRM_TIMEOUT_MS);
    };
    const ask = (question: string) => {
      lastSpeech.current = Date.now();
      if (!engine || (engine.canSpeak && !engine.canSpeak())) {
        armConfirm();
        return;
      }
      engine.speak(question, {
        onEnd: () => {
          lastSpeech.current = Date.now();
          armConfirm();
        },
        onError: armConfirm,
      });
    };
    const handle = (event: HeardEvent, receivedMs: number) => {
      if (overlapsOwnSpeech(event, receivedMs, lastSpeech.current)) return;
      const commands = activeCommands(entries.current.values());
      const id = matchCommand(event.text, commands.map((command) => command.id));
      setToast({ text: event.text, matched: id !== null, at: receivedMs });
      const command = id === null ? undefined : commands.find((c) => c.id === id);
      if (!command) return;
      if (command.id === 'yes' || command.id === 'no') clearConfirm();
      command.run();
      if (command.confirm) ask(`Are you sure you want to ${command.confirm}?`);
    };

    let stopped = false;
    let seq = -1;
    let timer = 0;
    const loop = async () => {
      if (stopped) return;
      const poll = await pollVoice(config.url, Math.max(seq, 0));
      if (stopped) return;
      setOnline(poll !== null);
      if (poll) {
        const receivedMs = Date.now();
        if (seq < 0 || poll.latest < seq) {
          seq = poll.latest;
        } else {
          for (const event of poll.events) {
            if (event.seq <= seq) continue;
            seq = event.seq;
            handle(event, receivedMs);
          }
          seq = Math.max(seq, poll.latest);
        }
      }
      timer = window.setTimeout(() => void loop(), poll ? POLL_MS : OFFLINE_RETRY_MS);
    };
    void loop();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      clearConfirm();
    };
  }, [config]);

  return (
    <VoiceContext.Provider value={registry}>
      {children}
      {config.enabled ? (
        <span className={`voice-badge ${online ? 'voice-badge-on' : ''}`} role="status">
          <Icon name="volume" /> {online ? 'Listening' : 'Voice off'}
        </span>
      ) : null}
      {toast ? (
        <p className={`voice-toast ${toast.matched ? '' : 'voice-toast-miss'}`} role="status" aria-live="polite">
          {toast.matched ? 'Heard' : 'Not a command'}: “{toast.text}”
        </p>
      ) : null}
    </VoiceContext.Provider>
  );
}
