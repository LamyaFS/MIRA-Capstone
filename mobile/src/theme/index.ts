// MIRA design tokens: modern, clean healthcare look.

export const colors = {
  background: '#F7F9FC',
  surface: '#FFFFFF',
  primary: '#1F6FEB',
  primaryPressed: '#1858BD',
  primaryMuted: '#E8F0FD',
  text: '#0F1B2D',
  textMuted: '#5B6B82',
  border: '#D9E1EC',
  danger: '#C62828',
  dangerMuted: '#FDECEC',
  success: '#2E7D32',
  white: '#FFFFFF',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const typography = {
  title: { fontSize: 28, fontWeight: '700', color: colors.text },
  heading: { fontSize: 20, fontWeight: '600', color: colors.text },
  body: { fontSize: 16, fontWeight: '400', color: colors.text },
  caption: { fontSize: 14, fontWeight: '400', color: colors.textMuted },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
} as const;
