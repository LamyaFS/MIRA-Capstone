// Central exercise -> illustration mapping for the kiosk (copies of the mobile
// app's images live in src/assets/exercises). Matched by stable exercise code.

import ex1 from '../assets/exercises/ex1.png';
import ex2 from '../assets/exercises/ex2.png';
import ex3 from '../assets/exercises/ex3.png';
import ex4 from '../assets/exercises/ex4.png';
import ex5 from '../assets/exercises/ex5.png';

const IMAGES_BY_CODE: Record<string, string> = {
  E1: ex1, // Arm Lift
  E2: ex2, // Lateral Trunk Tilt (side bend)
  E3: ex3, // Trunk Rotation
  E4: ex4, // Pelvic Rotation
  E5: ex5, // Squat
};

export function exerciseImage(code: string): string | null {
  return IMAGES_BY_CODE[code.trim().toUpperCase()] ?? null;
}
