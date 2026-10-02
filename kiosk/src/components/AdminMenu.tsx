// Hidden admin menu for development: a faint gear that must be PRESSED AND
// HELD for ~1.5 s (avoids accidental taps by patients). No PIN system yet.

import { useRef, useState } from 'react';

const HOLD_MS = 1500;

interface Props {
  deviceName: string | null;
  onSignOut: () => void;
}

export function AdminMenu({ deviceName, onSignOut }: Props) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);

  const startHold = () => {
    timer.current = window.setTimeout(() => setOpen(true), HOLD_MS);
  };
  const cancelHold = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  return (
    <>
      <button
        className="admin-trigger"
        aria-label="Kiosk administration (press and hold)"
        onPointerDown={startHold}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onContextMenu={(event) => event.preventDefault()}
      >
        ⚙
      </button>
      {open ? (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Kiosk administration">
          <div className="card admin-panel">
            <h2 style={{ margin: 0 }}>Kiosk administration</h2>
            <p className="subtitle" style={{ fontSize: 20 }}>
              {deviceName ? `Signed in as ${deviceName}` : 'Signed in'}
            </p>
            <button
              className="btn btn-secondary"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
            >
              Sign out this kiosk
            </button>
            <button className="btn btn-primary" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
