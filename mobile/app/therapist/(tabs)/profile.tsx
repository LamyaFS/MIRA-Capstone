// Therapist Profile: own name only. No Auth or security fields.

import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { ListItem } from '@/components/ui/ListItem';
import { ResourceState } from '@/components/ui/ResourceState';
import { useTherapistProfile } from '@/hooks/therapist';
import { spacing, typography } from '@/theme';

export default function TherapistProfileScreen() {
  const { signOut } = useAuth();
  const profile = useTherapistProfile();

  return (
    <ScreenContainer edges={['top']} refreshing={profile.refreshing} onRefresh={profile.refresh}>
      <Text style={typography.title} accessibilityRole="header">
        Profile
      </Text>

      <ResourceState {...profile} onRetry={profile.reload}>
        {(me) => (
          <Card>
            <View style={styles.identity}>
              <Avatar name={me.fullName} uri={me.avatarUrl} size={80} />
              <Text style={typography.heading}>{me.fullName}</Text>
              <Badge label="Therapist" tone="primary" />
            </View>
          </Card>
        )}
      </ResourceState>

      <Card>
        <ListItem title="My Information" icon="person-outline" onPress={() => router.push('/therapist/edit-profile')} />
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
