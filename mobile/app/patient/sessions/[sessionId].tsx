// Session detail: date, status, each exercise's prescription snapshot and
// completion, score and AI feedback. No device IDs, assignment IDs or
// therapist notes are loaded or shown.

import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { ScreenContainer } from '@/components/ScreenContainer';
import { SESSION_EXERCISE_STATUS_TONES, SESSION_STATUS_TONES } from '@/components/patient/exerciseVisuals';
import { FeedbackList } from '@/components/patient/FeedbackList';
import { ScoreSummary } from '@/components/patient/ScoreSummary';
import { sessionDate } from '@/components/patient/SessionCard';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { InfoNote } from '@/components/ui/InfoNote';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import {
  AI_FEEDBACK_DISCLAIMER,
  SCORE_DISCLAIMER,
  SESSION_EXERCISE_STATUS_LABELS,
  SESSION_STATUS_LABELS,
} from '@/constants/labels';
import { usePatientSession } from '@/hooks/patient';
import { formatDateTime, formatSetsReps } from '@/lib/format';
import { spacing, typography } from '@/theme';
import type { SessionExercise } from '@/types/patient';

function SessionExerciseCard({ item }: { item: SessionExercise }) {
  return (
    <Card>
      <View style={styles.titleRow}>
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

export default function SessionDetailScreen() {
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();
  const session = usePatientSession(sessionId);

  return (
    <ScreenContainer edges={['bottom']} refreshing={session.refreshing} onRefresh={session.refresh}>
      <ResourceState {...session} onRetry={session.reload}>
        {(item) => {
          if (!item) {
            return <EmptyState title="Session not found" message="This session is not available." />;
          }
          const hasScores = item.exercises.some((exercise) => exercise.score !== null);
          const hasFeedback = item.exercises.some((exercise) => exercise.feedback.length > 0);
          return (
            <View style={styles.sections}>
              <Card tone="soft">
                <View style={styles.titleRow}>
                  <Text style={[typography.heading, styles.flex]}>{formatDateTime(sessionDate(item))}</Text>
                  <Badge label={SESSION_STATUS_LABELS[item.status]} tone={SESSION_STATUS_TONES[item.status]} />
                </View>
                <Text style={typography.caption}>
                  {item.exercises.filter((exercise) => exercise.status === 'completed').length} of{' '}
                  {item.exercises.length} exercises completed
                </Text>
              </Card>

              <SectionHeader title="Exercises" />
              {item.exercises.map((exercise) => (
                <SessionExerciseCard key={exercise.id} item={exercise} />
              ))}

              {hasScores ? <InfoNote message={SCORE_DISCLAIMER} /> : null}
              {hasFeedback ? (
                <InfoNote message={AI_FEEDBACK_DISCLAIMER} />
              ) : null}
            </View>
          );
        }}
      </ResourceState>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sections: { gap: spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
