// Exercise detail for one ACTIVE assignment. Read-only prescription.
// "Start Session" calls the trusted start-session backend (never a direct
// insert); the session includes ALL active exercises in the plan.

import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { errorTextStyle } from '@/components/ErrorState';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Card } from '@/components/ui/Card';
import { ExerciseHero } from '@/components/ui/ExerciseImage';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatRow, StatTile } from '@/components/ui/StatTile';
import { usePatientAssignment } from '@/hooks/patient';
import { useStartSession } from '@/hooks/useStartSession';
import { spacing, typography } from '@/theme';

export default function ExerciseDetailScreen() {
  const { assignmentId } = useLocalSearchParams<{ assignmentId: string }>();
  const assignment = usePatientAssignment(assignmentId);
  const session = useStartSession();

  return (
    <ScreenContainer edges={['bottom']}>
      <ResourceState {...assignment} onRetry={assignment.reload}>
        {(item) => {
          if (!item || !item.exercise) {
            return (
              <EmptyState
                title="Exercise not available"
                message="This exercise is no longer part of your active plan."
              />
            );
          }
          const { exercise } = item;
          return (
            <View style={styles.sections}>
              <ExerciseHero code={exercise.code} name={exercise.name} />
              <Text style={typography.title}>{exercise.name}</Text>
              <Text style={typography.body}>{exercise.description}</Text>

              <StatRow>
                <StatTile value={String(item.sets)} label={item.sets === 1 ? 'Set' : 'Sets'} />
                <StatTile value={String(item.repetitions)} label={item.repetitions === 1 ? 'Repetition' : 'Repetitions'} />
              </StatRow>
              <Card tone="soft">
                <Text style={typography.label}>How often</Text>
                <Text style={typography.body}>{item.frequency}</Text>
              </Card>

              <SectionHeader title="How to do it" />
              <Card>
                <Text style={typography.body}>{exercise.instructions}</Text>
              </Card>

              {item.therapistInstructions ? (
                <>
                  <SectionHeader title="From your therapist" />
                  <Card>
                    <Text style={typography.body}>{item.therapistInstructions}</Text>
                  </Card>
                </>
              ) : null}

              <Text style={typography.caption}>A session includes all exercises in your current plan.</Text>
              {session.error ? <Text style={errorTextStyle}>{session.error}</Text> : null}
              <PrimaryButton label="Start Session" onPress={session.start} loading={session.starting} />
            </View>
          );
        }}
      </ResourceState>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sections: { gap: spacing.md },
});
