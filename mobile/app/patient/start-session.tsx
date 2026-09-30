// Controlled placeholder. Sessions must be started through the trusted
// session-start backend (Edge Function), which is not implemented yet.
// The app NEVER inserts rehab_sessions directly.

import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { IconCircle } from '@/components/ui/IconCircle';
import { InfoNote } from '@/components/ui/InfoNote';
import { spacing, typography } from '@/theme';

export default function StartSessionScreen() {
  return (
    <ScreenContainer edges={['bottom']} centered>
      <View style={styles.center}>
        <IconCircle name="play-circle-outline" size={96} />
        <Text style={[typography.heading, styles.text]}>Session start is coming next</Text>
        <Text style={[typography.body, styles.text]}>
          You will soon be able to start your session here and complete it with the MIRA robot.
        </Text>
      </View>
      <InfoNote message="Backend integration pending: sessions will be created securely by MIRA, not by the app." />
      <PrimaryButton label="Back to Exercise" onPress={() => router.back()} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: spacing.md },
  text: { textAlign: 'center' },
});
