import Ionicons from '@expo/vector-icons/Ionicons';
import type { ColorValue } from 'react-native';

type IconName = keyof typeof Ionicons.glyphMap;

// Builds a tabBarIcon renderer for Expo Router <Tabs>.
export function tabIcon(name: IconName) {
  return function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={color} size={size} />;
  };
}
