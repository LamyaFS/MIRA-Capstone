// Patient Profile: patient-visible account information only.
// Never shows internal identifiers, onboarding security fields or Auth metadata.

import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ListItem } from '@/components/ui/ListItem';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { CONDITION_LABELS } from '@/constants/labels';
import { useActiveTherapists, usePatientProfile } from '@/hooks/patient';
import { spacing, typography } from '@/theme';

export default function PatientProfileScreen() {
  const { signOut } = useAuth();
  const profile = usePatientProfile();
  const therapists = useActiveTherapists();

  return (
    <ScreenContainer
      edges={['top']}
      refreshing={profile.refreshing || therapists.refreshing}
      onRefresh={() => {
        void profile.refresh();
        void therapists.refresh();
      }}
    >
      <Text style={typography.title} accessibilityRole="header">
        Profile
      </Text>

      <ResourceState {...profile} onRetry={profile.reload}>
        {(me) => (
          <Card>
            <View style={styles.identity}>
              <Avatar name={me.fullName} uri={me.avatarUrl} size={80} />
              <Text style={typography.heading}>{me.fullName}</Text>
              <Text style={typography.caption}>Patient code: {me.patientCode}</Text>
              <Badge label={CONDITION_LABELS[me.conditionType]} tone="primary" />
            </View>
          </Card>
        )}
      </ResourceState>

      <SectionHeader title="My Therapists" />
      <ResourceState {...therapists} onRetry={therapists.reload}>
        {(list) => (
          <Card>
            {list.length === 0 ? (
              <Text style={typography.caption}>No therapist is currently assigned.</Text>
            ) : (
              list.map((therapist) => (
                <ListItem key={therapist.id} title={therapist.fullName} subtitle="Therapist" icon="medkit-outline" />
              ))
            )}
          </Card>
        )}
      </ResourceState>

      <SectionHeader title="Account" />
      <Card>
        <ListItem title="My Information" icon="person-outline" onPress={() => router.push('/patient/edit-profile')} />
        <ListItem title="Exercise History" icon="time-outline" onPress={() => router.push('/patient/sessions')} />
        <ListItem title="App Settings" subtitle="Coming soon" icon="settings-outline" disabled />
        <ListItem title="Help & Support" subtitle="Coming soon" icon="help-circle-outline" disabled />
        <ListItem title="Sign Out" icon="log-out-outline" destructive onPress={signOut} chevron={false} />
      </Card>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  identity: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
});
