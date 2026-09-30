// Temporary tab content until the real Phase 2 feature screens are built.

import type { ReactNode } from 'react';
import { Text } from 'react-native';

import { EmptyState } from './EmptyState';
import { ScreenContainer } from './ScreenContainer';
import { typography } from '@/theme';

interface Props {
  title: string;
  description: string;
  children?: ReactNode;
}

export function PlaceholderScreen({ title, description, children }: Props) {
  return (
    <ScreenContainer edges={['bottom']}>
      <Text style={typography.title}>{title}</Text>
      <EmptyState title="Coming soon" message={description} />
      {children}
    </ScreenContainer>
  );
}
