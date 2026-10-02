// "Connect Patient Session": 6-digit code entry with an on-screen keypad
// (physical keyboard digits also work). Errors are generic by design.

import { useCallback, useEffect, useRef, useState } from 'react';

import { pairSession } from '../services/kiosk';

const CODE_LENGTH = 6;

interface Props {
  onPaired: () => void;
}

export function PairView({ onPaired }: Props) {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const inFlight = useRef(false);

  const press = useCallback(
    (key: string) => {
      if (connecting) return;
      setError(null);
      if (key === 'clear') setDigits('');
      else if (key === 'back') setDigits((value) => value.slice(0, -1));
      else if (/^\d$/.test(key)) setDigits((value) => (value.length < CODE_LENGTH ? value + key : value));
    },
    [connecting],
  );

  // Physical keyboard support.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === 'Backspace') press('back');
      else if (event.key === 'Escape') press('clear');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press]);

  async function connect() {
    if (inFlight.current || digits.length !== CODE_LENGTH) return;
    inFlight.current = true;
    setConnecting(true);
    setError(null);
    const result = await pairSession({ code: digits });
    setDigits(''); // never keep a code around after an attempt
    inFlight.current = false;
    setConnecting(false);
    if (result.ok) onPaired();
    else setError(result.message);
  }

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

  return (
    <main className="screen">
      <h1 className="title">Connect Patient Session</h1>
      <p className="subtitle">Enter the 6-digit code shown in the patient&apos;s MIRA app.</p>
      <div className="pair-layout">
        <div className="pair-left">
          <div className="code-boxes" aria-label={`${digits.length} of ${CODE_LENGTH} digits entered`}>
            {Array.from({ length: CODE_LENGTH }, (_, index) => (
              <div key={index} className={`code-box ${index < digits.length ? 'filled' : ''}`}>
                {digits[index] ?? ''}
              </div>
            ))}
          </div>
          {error ? <p className="message message-error" role="alert">{error}</p> : null}
          <button className="btn btn-primary" onClick={connect} disabled={digits.length !== CODE_LENGTH || connecting}>
            {connecting ? 'Connecting…' : 'Connect'}
          </button>
        </div>
        <div className="keypad" role="group" aria-label="Keypad">
          {keys.map((key) => (
            <button
              key={key}
              className={`key ${key === 'clear' || key === 'back' ? 'key-muted' : ''}`}
              onClick={() => press(key)}
              disabled={connecting}
              aria-label={key === 'back' ? 'Delete' : key === 'clear' ? 'Clear' : key}
            >
              {key === 'back' ? '⌫' : key === 'clear' ? 'Clear' : key}
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
