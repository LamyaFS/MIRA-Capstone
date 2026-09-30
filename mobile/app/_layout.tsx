// Root layout and the CENTRAL routing guard.
// resolveDestination() (src/auth/onboarding.ts) picks exactly one destination;
// Stack.Protected makes every other route unreachable. When the destination
// changes, Expo Router redirects to the only remaining available screen.
// Every route file under app/ must be listed here so none is left unguarded.

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AuthProvider, useAuth } from '@/auth/AuthProvider';

function GuardedStack() {
  const { destination } = useAuth();
  const is = (value: typeof destination) => destination === value;

  return (
    <Stack screenOptions={{ headerShown: false, animation: 'fade' }}>
      <Stack.Protected guard={is('loading')}>
        <Stack.Screen name="index" />
      </Stack.Protected>

      <Stack.Protected guard={is('login')}>
        <Stack.Screen name="(auth)/login" />
      </Stack.Protected>
      <Stack.Protected guard={is('verify-email')}>
        <Stack.Screen name="(auth)/verify-email" />
      </Stack.Protected>
      <Stack.Protected guard={is('expired-credential')}>
        <Stack.Screen name="(auth)/expired-credential" />
      </Stack.Protected>
      <Stack.Protected guard={is('change-password')}>
        <Stack.Screen name="(auth)/change-password" />
      </Stack.Protected>
      <Stack.Protected guard={is('complete-profile')}>
        <Stack.Screen name="(auth)/complete-profile" />
      </Stack.Protected>

      <Stack.Protected guard={is('patient')}>
        <Stack.Screen name="patient" />
      </Stack.Protected>
      <Stack.Protected guard={is('therapist')}>
        <Stack.Screen name="therapist" />
      </Stack.Protected>

      <Stack.Protected guard={is('unsupported-role')}>
        <Stack.Screen name="account-unavailable" />
      </Stack.Protected>
      <Stack.Protected guard={is('status-error')}>
        <Stack.Screen name="status-error" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <GuardedStack />
    </AuthProvider>
  );
}
