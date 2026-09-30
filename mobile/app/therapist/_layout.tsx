// Therapist area. Reachable only when the central guard resolves to 'therapist'.
// Data access is still enforced server-side by RLS and trusted functions.

import { Tabs } from 'expo-router';

import { tabIcon } from '@/components/tabIcon';
import { colors } from '@/theme';

// Open the Home tab first (these layouts have no index route).
export const unstable_settings = { initialRouteName: 'home' };

export default function TherapistLayout() {
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        headerTitleStyle: { color: colors.text },
      }}
    >
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: tabIcon('home-outline') }} />
      <Tabs.Screen name="patients" options={{ title: 'Patients', tabBarIcon: tabIcon('people-outline') }} />
      <Tabs.Screen name="sessions" options={{ title: 'Sessions', tabBarIcon: tabIcon('calendar-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
