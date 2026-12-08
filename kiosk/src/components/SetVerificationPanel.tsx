import type { SetVerification } from '../monitoring/setVerification';
import { useVoiceCommands } from '../voice/registry';
import { ExerciseVideo } from './ExerciseVideo';
import { Icon } from './Icon';

export function CheckingPanel() {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="verify-checking-title">
      <div className="card dialog verify-dialog" aria-busy="true">
        <span className="verify-spinner" aria-hidden="true" />
        <h2 id="verify-checking-title" className="dialog-title">
          Checking your exercise…
        </h2>
      </div>
    </div>
  );
}

interface DecisionProps {
  verification: SetVerification;
  expectedName: string;
  predictedName: string | null;
  canRepeat: boolean;
  onRepeat: () => void;
  onWatchDemo: () => void;
  onContinue: () => void;
}

export function DecisionPanel({ verification, expectedName, predictedName, canRepeat, onRepeat, onWatchDemo, onContinue }: DecisionProps) {
  const wrong = verification.outcome === 'wrong_exercise';
  const mixed = verification.outcome === 'mixed_exercise';
  useVoiceCommands(
    [
      ...(canRepeat ? [{ id: 'repeat-set' as const, run: onRepeat }] : []),
      ...(wrong || mixed ? [{ id: 'watch-demo' as const, run: onWatchDemo }] : []),
      { id: 'continue-unverified', run: onContinue },
    ],
    { exclusive: true },
  );
  const title = wrong || mixed ? "Let's try this set again" : "I couldn't check this set";
  const message = wrong
    ? predictedName
      ? `Your movement looked like ${predictedName.toLowerCase()}, but your prescribed exercise is ${expectedName.toLowerCase()}.`
      : `Your movement didn't look like ${expectedName.toLowerCase()}.`
    : mixed
      ? `Some of your repetitions didn't look like ${expectedName.toLowerCase()}.`
      : verification.outcome === 'uncertain'
        ? "I couldn't clearly recognize your movements during this set. You can try again or continue."
        : "I couldn't track your movements clearly enough to assess this set.";
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="verify-decision-title">
      <div className="card dialog verify-dialog">
        <h2 id="verify-decision-title" className="dialog-title">
          {title}
        </h2>
        <p className="dialog-message verify-message">{message}</p>
        {!canRepeat ? <p className="dialog-message rest-hint">You can continue with the next part of your session.</p> : null}
        <div className="dialog-actions verify-actions">
          <button type="button" className="btn btn-outline btn-lg" onClick={onContinue}>
            Continue Without Score
          </button>
          {wrong || mixed ? (
            <button type="button" className="btn btn-secondary btn-lg" onClick={onWatchDemo}>
              <Icon name="play" /> Watch Demonstration
            </button>
          ) : null}
          {canRepeat ? (
            <button type="button" className="btn btn-primary btn-lg" onClick={onRepeat}>
              Repeat Set <Icon name="arrowRight" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function DemoPanel({ code, name, onClose }: { code: string; name: string; onClose: () => void }) {
  useVoiceCommands([{ id: 'back-to-plan', run: onClose }]);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`${name} demonstration`}>
      <div className="card dialog verify-demo">
        <ExerciseVideo code={code} name={name} />
        <button type="button" className="btn btn-primary btn-lg" onClick={onClose}>
          <Icon name="arrowLeft" /> Back
        </button>
      </div>
    </div>
  );
}
