// Therapist view of one actively linked patient: plan (read-only), session
// summary, recent sessions, AI feedback and private therapist notes.
// Everything is limited by RLS to the current active relationship.

import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { FeedbackList } from '@/components/patient/FeedbackList';
import { SessionCard } from '@/components/patient/SessionCard';
import { NoteCard } from '@/components/therapist/NoteCard';
import { TherapistAssignmentCard } from '@/components/therapist/TherapistAssignmentCard';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { InfoNote } from '@/components/ui/InfoNote';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatRow, StatTile } from '@/components/ui/StatTile';
import { CONDITION_LABELS } from '@/constants/labels';
import { useTherapistNotes, useTherapistPatient } from '@/hooks/therapist';
import { formatScore } from '@/lib/format';
import { computeProgressSummary } from '@/services/progress';
import { deactivatePrescription } from '@/services/therapistActions';
import { colors, spacing, typography } from '@/theme';

export default function TherapistPatientDetailScreen() {
  const { patientId } = useLocalSearchParams<{ patientId: string }>();
  const detail = useTherapistPatient(patientId);
  const notes = useTherapistNotes(patientId);
  const [showPast, setShowPast] = useState(false);

  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);

  // Refresh when returning from the note / prescription editors (skip first focus).
  const focusedOnce = useRef(false);
  const { refresh: refreshNotes } = notes;
  const { refresh: refreshDetail } = detail;
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) {
        void refreshNotes();
        void refreshDetail();
      }
      focusedOnce.current = true;
    }, [refreshNotes, refreshDetail]),
  );

  function confirmDeactivate(assignmentId: string, exerciseName: string) {
    Alert.alert(
      'Deactivate prescription?',
      `${exerciseName} will be removed from the patient's active plan. It stays in the prescription history and cannot be reactivated.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Deactivate',
          style: 'destructive',
          onPress: async () => {
            setDeactivatingId(assignmentId);
            const result = await deactivatePrescription(assignmentId);
            setDeactivatingId(null);
            if (!result.ok) Alert.alert('Could not deactivate', result.message);
            void refreshDetail();
          },
        },
      ],
    );
  }

  return (
    <ScreenContainer
      edges={['bottom']}
      refreshing={detail.refreshing || notes.refreshing}
      onRefresh={() => {
        void detail.refresh();
        void notes.refresh();
      }}
    >
      <ResourceState {...detail} onRetry={detail.reload}>
        {(data) => {
          if (!data) {
            return (
              <EmptyState
                title="Patient not available"
                message="This patient is not currently assigned to you."
              />
            );
          }
          const { patient } = data;
          const active = data.assignments.filter((item) => item.isActive);
          const past = data.assignments.filter((item) => !item.isActive);
          const summary = computeProgressSummary(data.sessions);

          return (
            <View style={styles.sections}>
              <Card>
                <View style={styles.identity}>
                  <Avatar name={patient.fullName} size={64} />
                  <View style={styles.flex}>
                    <Text style={typography.heading}>{patient.fullName}</Text>
                    <Text style={typography.caption}>{patient.patientCode}</Text>
                    <View style={styles.badges}>
                      <Badge label={CONDITION_LABELS[patient.conditionType]} tone="primary" />
                      <Badge label="Active" tone="success" />
                    </View>
                  </View>
                </View>
              </Card>

              <SectionHeader title="Rehabilitation Plan" />
              <PrimaryButton
                label="Assign Exercise"
                onPress={() =>
                  router.push({ pathname: '/therapist/prescription-editor', params: { patientId: patient.id } })
                }
              />
              {active.length === 0 ? (
                <EmptyState title="No active exercises" message="This patient has no active exercise plan." />
              ) : (
                active.map((assignment) => (
                  <TherapistAssignmentCard
                    key={assignment.id}
                    assignment={assignment}
                    busy={deactivatingId === assignment.id}
                    onEdit={() =>
                      router.push({
                        pathname: '/therapist/prescription-editor',
                        params: { patientId: patient.id, assignmentId: assignment.id },
                      })
                    }
                    onDeactivate={() => confirmDeactivate(assignment.id, assignment.exercise?.name ?? 'This exercise')}
                  />
                ))
              )}
              {past.length > 0 ? (
                <Pressable accessibilityRole="button" onPress={() => setShowPast((value) => !value)} hitSlop={8}>
                  <Text style={styles.link}>
                    {showPast ? 'Hide' : 'Show'} past prescriptions ({past.length})
                  </Text>
                </Pressable>
              ) : null}
              {showPast
                ? past.map((assignment) => <TherapistAssignmentCard key={assignment.id} assignment={assignment} />)
                : null}

              <SectionHeader title="Session Summary" />
              <StatRow>
                <StatTile value={String(summary.completedSessions)} label="Sessions completed" />
                <StatTile value={String(summary.completedExercises)} label="Exercises completed" />
                <StatTile value={formatScore(summary.latestTotalScore)} label="Latest total score" />
              </StatRow>

              <SectionHeader title="Recent Sessions" />
              {data.sessions.length === 0 ? (
                <EmptyState title="No sessions yet" message="This patient's sessions will appear here." />
              ) : (
                data.sessions.slice(0, 3).map((session) => (
                  <SessionCard
                    key={session.id}
                    session={session}
                    onPress={() =>
                      router.push({ pathname: '/therapist/sessions/[sessionId]', params: { sessionId: session.id } })
                    }
                  />
                ))
              )}

              <SectionHeader title="Recent AI Feedback" />
              {summary.recentFeedback.length === 0 ? (
                <EmptyState title="No AI feedback yet" message="Automated movement feedback will appear after sessions." />
              ) : (
                <FeedbackList items={summary.recentFeedback} showDisclaimer={false} />
              )}

              <SectionHeader title="Therapist Notes" />
              <InfoNote message="Private clinician notes. Patients never see these notes." />
              <PrimaryButton
                label="Add Note"
                variant="secondary"
                onPress={() => router.push({ pathname: '/therapist/note-editor', params: { patientId: patient.id } })}
              />
              <ResourceState {...notes} onRetry={notes.reload}>
                {(list) =>
                  list.length === 0 ? (
                    <EmptyState title="No notes yet" message="Notes you and other assigned therapists add will appear here." />
                  ) : (
                    <View style={styles.list}>
                      {list.map((note) => (
                        <NoteCard
                          key={note.id}
                          note={note}
                          onEdit={() =>
                            router.push({
                              pathname: '/therapist/note-editor',
                              params: { patientId: patient.id, noteId: note.id },
                            })
                          }
                        />
                      ))}
                    </View>
                  )
                }
              </ResourceState>
            </View>
          );
        }}
      </ResourceState>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sections: { gap: spacing.md },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1, gap: 2 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs },
  list: { gap: spacing.sm },
  link: { color: colors.primary, fontWeight: '600' },
});
