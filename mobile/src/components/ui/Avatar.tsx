// Shows the user's avatar image if set, otherwise their initials. No stock photos.

import { Image, StyleSheet, Text, View } from 'react-native';

import { initials } from '@/lib/format';
import { colors } from '@/theme';

interface Props {
  name: string;
  uri?: string | null;
  size?: number;
}

export function Avatar({ name, uri, size = 48 }: Props) {
  const dimension = { width: size, height: size, borderRadius: size / 2 };

  if (uri) {
    return <Image source={{ uri }} style={[styles.base, dimension]} accessibilityLabel={`${name} profile picture`} />;
  }

  return (
    <View style={[styles.base, styles.fallback, dimension]} accessibilityLabel={`${name} initials`}>
      <Text style={[styles.initials, { fontSize: size * 0.38 }]}>{initials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { backgroundColor: colors.primaryMuted },
  fallback: { alignItems: 'center', justifyContent: 'center' },
  initials: { color: colors.primary, fontWeight: '700' },
});
