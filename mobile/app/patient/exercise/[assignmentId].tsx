// Exercise detail for one ACTIVE assignment. Read-only prescription.
// "Start Session" does not create sessions from the client: the trusted
// session-start backend is not implemented yet, so it opens a placeholder.

import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { exerciseIcon } from '@/components/patient/exerciseVisuals';
import { Card } from '@/components/ui/Card';
import { IconCircle } from '@/components/ui/IconCircle';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatRow, StatTile } from '@/components/ui/StatTile';
import { usePatientAssignment } from '@/hooks/patient';
import { colors, radius, spacing, typography } from '@/theme';

export default function ExerciseDetailScreen() {
  const { assignmentId } = useLocalSearchParams<{ assignmentId: string }>();
  const assignment = usePatientAssignment(assignmentId);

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
              <View style={styles.hero}>
                <IconCircle name={exerciseIcon(exercise.code)} size={96} background={colors.surface} />
              </View>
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

              <PrimaryButton label="Start Session" onPress={() => router.push('/patient/start-session')} />
            </View>
          );
        }}
      </ResourceState>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sections: { gap: spacing.md },
  hero: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryMuted,
    borderRadius: radius.lg,
    paddingVertical: spacing.xl,
  },
});
