// Therapist only: the AI movement-quality estimate of each bout (5 repetitions)
// of one exercise, each set's average and the exercise average (means of the
// scored bouts), labelled "AI estimate". Never used on patient screens.

import { StyleSheet, Text, View } from 'react-native';

import { Badge } from '@/components/ui/Badge';
import { AI_ESTIMATE, averageOf, bySet, formatAverage, formatBoutScore, type BoutScore } from '@/lib/boutScores';
import { colors, spacing, typography } from '@/theme';

export function BoutScoresList({ scores }: { scores: BoutScore[] }) {
  if (scores.length === 0) return null;
  const average = averageOf(scores);
  return (
    <View style={styles.box} accessibilityLabel={`${AI_ESTIMATE} per 5 repetitions`}>
      <View style={styles.head}>
        <Text style={typography.label}>Movement quality per 5 repetitions</Text>
        <Badge label={AI_ESTIMATE} tone="neutral" />
      </View>
      {bySet(scores).map((set) => (
        <View key={set.setNumber} style={styles.set}>
          <Text style={[typography.caption, styles.setTitle]}>Set {set.setNumber}</Text>
          {set.bouts.map((s) => (
            <Text key={s.boutNumber} style={typography.caption}>
              {formatBoutScore(s)}
            </Text>
          ))}
          {set.average ? <Text style={typography.caption}>{formatAverage('Set average', set.average)}</Text> : null}
        </View>
      ))}
      {average ? <Text style={[typography.caption, styles.average]}>{formatAverage('Exercise average', average)}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  set: { gap: 2 },
  setTitle: { fontWeight: '600' },
  average: { fontWeight: '600', color: colors.text },
});
