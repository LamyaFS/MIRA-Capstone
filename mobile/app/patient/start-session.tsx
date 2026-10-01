// Session preparation. The session was created (or an existing open session
// was returned) by the trusted start-session backend. It stays PENDING: the
// MIRA robot/kiosk connection is not available yet, so nothing is "started"
// or completed here.

import { router, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { SESSION_STATUS_TONES } from '@/components/patient/exerciseVisuals';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ExerciseThumbnail } from '@/components/ui/ExerciseImage';
import { IconCircle } from '@/components/ui/IconCircle';
import { InfoNote } from '@/components/ui/InfoNote';
import { ListItem } from '@/components/ui/ListItem';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SESSION_STATUS_LABELS } from '@/constants/labels';
import { usePatientSession } from '@/hooks/patient';
import { useCancelSession } from '@/hooks/useCancelSession';
import { formatSetsReps } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

export default function SessionPreparationScreen() {
  const { sessionId, created } = useLocalSearchParams<{ sessionId?: string; created?: string }>();
  const session = usePatientSession(sessionId);
  const isNew = created === '1';

  // After cancelling, go back to Exercises where a new session can be prepared.
  const onCancelled = useCallback(() => {
    Alert.alert('Session cancelled', 'You can prepare a new session whenever you are ready.');
    router.navigate('/patient/exercises');
  }, []);
  const cancel = useCancelSession(onCancelled);

  return (
    <ScreenContainer edges={['bottom']} refreshing={session.refreshing} onRefresh={session.refresh}>
      <ResourceState {...session} onRetry={session.reload}>
        {(item) => {
          if (!item) {
            return <EmptyState title="Session not available" message="This session could not be found." />;
          }
          return (
            <View style={styles.sections}>
              <View style={styles.center}>
                <IconCircle
                  name={isNew ? 'checkmark-circle-outline' : 'time-outline'}
                  size={80}
                  color={isNew ? colors.success : colors.primary}
                  background={isNew ? colors.successMuted : colors.primaryMuted}
                />
                <Text style={[typography.heading, styles.centerText]}>
                  {isNew ? 'Your session is ready' : 'You already have an open session'}
                </Text>
                <Badge label={SESSION_STATUS_LABELS[item.status]} tone={SESSION_STATUS_TONES[item.status]} />
                <Text style={[typography.body, styles.centerText]}>
                  Exercise execution will begin once MIRA connects to this session.
                </Text>
              </View>

              <SectionHeader title={`Exercises (${item.exercises.length})`} />
              <Card>
                {item.exercises.map((exercise) => (
                  <ListItem
                    key={exercise.id}
                    title={`${exercise.sequenceNumber}. ${exercise.exerciseName ?? 'Exercise'}`}
                    subtitle={formatSetsReps(exercise.prescribedSets, exercise.prescribedRepetitions)}
                    leading={<ExerciseThumbnail code={exercise.exerciseCode} name={exercise.exerciseName} size={48} />}
                  />
                ))}
              </Card>

              <InfoNote message="Development build: the MIRA robot connection is not available yet, so this session stays pending." />

              <PrimaryButton
                label="View Session"
                variant="secondary"
                onPress={() => router.push({ pathname: '/patient/sessions/[sessionId]', params: { sessionId: item.id } })}
              />
              <PrimaryButton label="Return Home" onPress={() => router.navigate('/patient/home')} />
              {item.status === 'pending' ? (
                <PrimaryButton
                  label="Connect to MIRA"
                  onPress={() => router.push({ pathname: '/patient/connect', params: { sessionId: item.id } })}
                />
              ) : null}
              {item.status === 'pending' ? (
                <PrimaryButton
                  label="Cancel Session"
                  variant="danger"
                  onPress={() => cancel.confirmCancel(item.id)}
                  loading={cancel.cancelling}
                />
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
  center: { alignItems: 'center', gap: spacing.sm },
  centerText: { textAlign: 'center' },
});
