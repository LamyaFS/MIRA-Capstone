// Central mapping from exercise -> bundled illustration.
// This is the ONLY place that require()s exercise images.
//
// Exercises are identified primarily by their stable `code` (E1–E5, seeded by
// the exercises migration). Names are a fallback, normalised and aliased,
// because the image files use slightly different names than the database:
//   ex2.png "Side Bend"       = E2 "Lateral Trunk Tilt"
//   ex4.png "Pelvis Rotation" = E4 "Pelvic Rotation"

import type { ImageSourcePropType } from 'react-native';

type ExerciseCode = 'E1' | 'E2' | 'E3' | 'E4' | 'E5';

const IMAGES_BY_CODE: Record<ExerciseCode, ImageSourcePropType> = {
  E1: require('../../assets/exercises/ex1.png'), // Arm Lift
  E2: require('../../assets/exercises/ex2.png'), // Lateral Trunk Tilt (side bend)
  E3: require('../../assets/exercises/ex3.png'), // Trunk Rotation
  E4: require('../../assets/exercises/ex4.png'), // Pelvic Rotation
  E5: require('../../assets/exercises/ex5.png'), // Squat
};

// Normalised exercise names (and known aliases) -> code.
const CODE_BY_NAME: Record<string, ExerciseCode> = {
  'arm lift': 'E1',
  'lateral trunk tilt': 'E2',
  'side bend': 'E2',
  'trunk rotation': 'E3',
  'pelvic rotation': 'E4',
  'pelvis rotation': 'E4',
  squat: 'E5',
};

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

function isExerciseCode(value: string): value is ExerciseCode {
  return value in IMAGES_BY_CODE;
}

export interface ExerciseRef {
  code?: string | null;
  name?: string | null;
}

// Returns the bundled illustration for an exercise, or null if none matches
// (callers then fall back to the icon placeholder).
export function getExerciseImage({ code, name }: ExerciseRef): ImageSourcePropType | null {
  const normalizedCode = code?.trim().toUpperCase();
  if (normalizedCode && isExerciseCode(normalizedCode)) return IMAGES_BY_CODE[normalizedCode];

  const byName = name ? CODE_BY_NAME[normalize(name)] : undefined;
  return byName ? IMAGES_BY_CODE[byName] : null;
}
