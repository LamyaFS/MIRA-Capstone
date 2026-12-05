import type { BoutResult } from '../monitoring/boutAnalysis.ts';

export const SCORE_BANDS: readonly { min: number; comment: string }[] = [
  { min: 40, comment: 'Great control. Keep it up!' },
  { min: 30, comment: 'Good work. Try to move a little slower and through the full range.' },
  { min: 0, comment: "Let's slow down and follow the video closely for the next ones." },
];

export function scoreComment(ts: number): string {
  return (SCORE_BANDS.find((band) => ts >= band.min) ?? SCORE_BANDS[SCORE_BANDS.length - 1]!).comment;
}

export function scoreSpeech(result: BoutResult): string | null {
  if (result.scored) {
    const rough = result.lowConfidence ? " I couldn't see all of you, so it's a rough estimate." : '';
    return `You scored ${Math.round(result.ts)} out of 50.${rough} ${scoreComment(result.ts)}`;
  }
  switch (result.reason) {
    case 'not_visible':
      return "I couldn't see your whole body for those repetitions, so I couldn't score them. Please stay inside the camera view.";
    case 'two_people':
      return 'I can see more than one person, so I could not score those repetitions.';
    case 'too_short':
      return 'Those repetitions were too quick for me to score.';
    default:
      return null;
  }
}
