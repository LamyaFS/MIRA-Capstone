// One exercise within a rehab session: prescription snapshot, completion,
// score and AI feedback. Shared by the patient and therapist session screens.

import { StyleSheet, Text, View } from 'react-native';

import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ExerciseThumbnail } from '@/components/ui/ExerciseImage';
import { SESSION_EXERCISE_STATUS_LABELS } from '@/constants/labels';
import { formatSetsReps } from '@/lib/format';
import { spacing, typography } from '@/theme';
import type { SessionExercise } from '@/types/patient';

import { SESSION_EXERCISE_STATUS_TONES } from './exerciseVisuals';
import { FeedbackList } from './FeedbackList';
import { ScoreSummary } from './ScoreSummary';

export function SessionExerciseCard({ item }: { item: SessionExercise }) {
  return (
    <Card>
      <View style={styles.titleRow}>
        <ExerciseThumbnail code={item.exerciseCode} name={item.exerciseName} size={44} />
        <Text style={[typography.subheading, styles.flex]} numberOfLines={2}>
          {item.sequenceNumber}. {item.exerciseName ?? 'Exercise'}
        </Text>
        <Badge label={SESSION_EXERCISE_STATUS_LABELS[item.status]} tone={SESSION_EXERCISE_STATUS_TONES[item.status]} />
      </View>
      <Text style={typography.caption}>
        Prescribed: {formatSetsReps(item.prescribedSets, item.prescribedRepetitions)}
      </Text>
      <Text style={typography.caption}>
        Completed: {formatSetsReps(item.setsCompleted, item.repetitionsCompleted)}
      </Text>
      {item.prescribedInstructions ? (
        <Text style={typography.caption}>Therapist instructions: {item.prescribedInstructions}</Text>
      ) : null}
      {item.score ? <ScoreSummary score={item.score} /> : null}
      {item.feedback.length > 0 ? <FeedbackList items={item.feedback} showDisclaimer={false} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
