import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';

import { colors, spacing } from '@/theme';

interface Props {
  children: ReactNode;
  // Screens inside a tab navigator already have a header; skip the top inset.
  edges?: Edge[];
  scroll?: boolean;
  centered?: boolean;
}

export function ScreenContainer({ children, edges = ['top', 'bottom'], scroll = true, centered = false }: Props) {
  const content = <View style={[styles.content, centered && styles.centered]}>{children}</View>;

  return (
    <SafeAreaView style={styles.safeArea} edges={edges}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {scroll ? (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {content}
          </ScrollView>
        ) : (
          content
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  content: { flex: 1, padding: spacing.lg, gap: spacing.md },
  centered: { justifyContent: 'center' },
});
