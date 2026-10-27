// Prescribed sets and repetitions as two tiles (preparation and countdown).

import type { KioskSessionExercise } from '../types';
import { Icon } from './Icon';

export function DoseTiles({ exercise, compact = false }: { exercise: KioskSessionExercise; compact?: boolean }) {
  const tiles = [
    { icon: 'dumbbell' as const, label: 'Sets', value: exercise.prescribedSets },
    { icon: 'repeat' as const, label: 'Repetitions', value: exercise.prescribedRepetitions },
  ];
  return (
    <div className={`dose-tiles ${compact ? 'dose-tiles-compact' : ''}`}>
      {tiles.map((tile) => (
        <div key={tile.label} className="dose-tile">
          <span className="icon-circle">
            <Icon name={tile.icon} />
          </span>
          <span className="dose-tile-text">
            <span className="dose-tile-label">{tile.label}</span>
            <span className="dose-tile-value">{tile.value}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
