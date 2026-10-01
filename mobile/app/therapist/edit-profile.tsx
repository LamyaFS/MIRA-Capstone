// "My Information": the therapist may edit only their full name (column
// grants + RLS on their own profile row).

import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAuth } from '@/auth/AuthProvider';
import { AppTextInput } from '@/components/AppTextInput';
import { errorTextStyle } from '@/components/ErrorState';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { ResourceState } from '@/components/ui/ResourceState';
import { useTherapistProfile } from '@/hooks/therapist';
import { ERROR_MESSAGES, toAppError } from '@/lib/errors';
import { updateMyFullName } from '@/services/profile';
import { spacing } from '@/theme';

export default function TherapistEditProfileScreen() {
  const { user } = useAuth();
  const profile = useTherapistProfile();
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (profile.data) setFullName((current) => current || profile.data?.fullName || '');
  }, [profile.data]);

  async function handleSave() {
    if (inFlight.current || !user) return;
    const trimmed = fullName.trim();
    if (!trimmed || trimmed.length > 200) {
      setError('Please enter your full name.');
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      await updateMyFullName(user.id, trimmed);
      router.back();
    } catch (err) {
      setError(ERROR_MESSAGES[toAppError(err).kind].message);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <ScreenContainer edges={['bottom']}>
      <ResourceState {...profile} onRetry={profile.reload}>
        {() => (
          <View style={styles.sections}>
            <AppTextInput
              label="Full name"
              value={fullName}
              onChangeText={setFullName}
              autoComplete="name"
              textContentType="name"
              maxLength={200}
              editable={!saving}
            />
            {error ? <Text style={errorTextStyle}>{error}</Text> : null}
            <PrimaryButton label="Save" onPress={handleSave} loading={saving} />
          </View>
        )}
      </ResourceState>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sections: { gap: spacing.md },
});
