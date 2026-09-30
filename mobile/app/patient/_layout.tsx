// Patient area. Reachable only when the central guard resolves to 'patient'
// (fully onboarded). Data access is still enforced server-side by RLS.

import { Tabs } from 'expo-router';

import { tabIcon } from '@/components/tabIcon';
import { colors } from '@/theme';

// Open the Home tab first (these layouts have no index route).
export const unstable_settings = { initialRouteName: 'home' };

export default function PatientLayout() {
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        headerTitleStyle: { color: colors.text },
      }}
    >
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: tabIcon('home-outline') }} />
      <Tabs.Screen name="exercises" options={{ title: 'Exercises', tabBarIcon: tabIcon('barbell-outline') }} />
      <Tabs.Screen name="progress" options={{ title: 'Progress', tabBarIcon: tabIcon('stats-chart-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
