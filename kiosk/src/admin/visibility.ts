// Where the press-and-hold admin gear may appear during a session. It stays
// available on the plan, preparation, results and summary screens, but is
// hidden while the patient is counting down or exercising, so it can never be
// reached by accident in the middle of an exercise.

export type RunnerPhaseKind = 'overview' | 'prepare' | 'countdown' | 'exercise' | 'result' | 'complete';

const HIDDEN: ReadonlySet<RunnerPhaseKind> = new Set(['countdown', 'exercise']);

export function adminAllowedDuring(phase: RunnerPhaseKind): boolean {
  return !HIDDEN.has(phase);
}

// Which items the admin gear offers on each kiosk screen (empty: no gear).
// Wi-Fi Settings is protected by the robot's own PIN and needs no Supabase
// sign-in, so it is also offered before sign-in (first boot, or signed out
// without a network) to restore connectivity. Signing out exists only for a
// signed-in kiosk.

export type AdminItem = 'wifi' | 'signout';
export type KioskViewKind = 'loading' | 'config-error' | 'signed-out' | 'not-kiosk' | 'ready' | 'connected' | 'error';

const WIFI_ONLY: readonly AdminItem[] = ['wifi'];
const ALL_ITEMS: readonly AdminItem[] = ['wifi', 'signout'];
const NONE: readonly AdminItem[] = [];

export function adminItems(view: KioskViewKind, signedIn: boolean, runnerAllowsAdmin: boolean): readonly AdminItem[] {
  if (view === 'signed-out' || view === 'config-error') return WIFI_ONLY;
  if (!signedIn) return NONE;
  if (view === 'connected' && !runnerAllowsAdmin) return NONE;
  return ALL_ITEMS;
}
