// Therapist only: the AI movement-quality estimate of each set of one exercise
// and the exercise average (mean of its scored sets), labelled "AI estimate".
// Never used on patient screens.

import { StyleSheet, Text, View } from 'react-native';

import { Badge } from '@/components/ui/Badge';
import { AI_ESTIMATE, exerciseAverage, formatAverage, formatSetScore, type SetScore } from '@/lib/setScores';
import { colors, spacing, typography } from '@/theme';

export function SetScoresList({ scores }: { scores: SetScore[] }) {
  if (scores.length === 0) return null;
  const average = exerciseAverage(scores);
  return (
    <View style={styles.box} accessibilityLabel={`${AI_ESTIMATE} per set`}>
      <View style={styles.head}>
        <Text style={typography.label}>Movement quality per set</Text>
        <Badge label={AI_ESTIMATE} tone="neutral" />
      </View>
      {[...scores]
        .sort((a, b) => a.setNumber - b.setNumber)
        .map((s) => (
          <Text key={s.setNumber} style={typography.caption}>
            {formatSetScore(s)}
          </Text>
        ))}
      {average ? <Text style={[typography.caption, styles.average]}>{formatAverage(average)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  average: { fontWeight: '600', color: colors.text },
});
