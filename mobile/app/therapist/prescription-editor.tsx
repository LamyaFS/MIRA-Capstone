// Assign a new exercise (create) or edit an existing prescription (replace).
// All writes go through the trusted manage-prescription Edge Function.
// Editing never changes a prescription in place: the backend deactivates the
// old row and creates a new one, preserving history.

import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppTextInput } from '@/components/AppTextInput';
import { EmptyState } from '@/components/EmptyState';
import { errorTextStyle } from '@/components/ErrorState';
import { PrimaryButton } from '@/components/PrimaryButton';
import { ScreenContainer } from '@/components/ScreenContainer';
import { Card } from '@/components/ui/Card';
import { FilterChips } from '@/components/ui/FilterChips';
import { ExerciseThumbnail } from '@/components/ui/ExerciseImage';
import { InfoNote } from '@/components/ui/InfoNote';
import { ResourceState } from '@/components/ui/ResourceState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { useActiveExercises, useTherapistAssignment } from '@/hooks/therapist';
import {
  createPrescription,
  PRESCRIPTION_LIMITS,
  replacePrescription,
  validatePrescription,
} from '@/services/therapistActions';
import { colors, spacing, typography } from '@/theme';
import type { PrescriptionValues } from '@/types/actions';

const FREQUENCY_PRESETS = [
  { value: 'Daily', label: 'Daily' },
  { value: 'Twice daily', label: 'Twice daily' },
  { value: '3 times per week', label: '3× / week' },
] as const;

function toInt(text: string): number {
  return /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN;
}

export default function PrescriptionEditorScreen() {
  const { patientId, assignmentId } = useLocalSearchParams<{ patientId: string; assignmentId?: string }>();
  const isReplace = Boolean(assignmentId);
  const exercises = useActiveExercises();
  const existing = useTherapistAssignment(assignmentId);

  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const [sets, setSets] = useState('');
  const [repetitions, setRepetitions] = useState('');
  const [frequency, setFrequency] = useState('Daily');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const prefilled = useRef(false);

  // Replace mode: pre-fill from the current prescription (once).
  useEffect(() => {
    const current = existing.data;
    if (!current || prefilled.current) return;
    prefilled.current = true;
    setSets(String(current.sets));
    setRepetitions(String(current.repetitions));
    setFrequency(current.frequency);
    setInstructions(current.therapistInstructions ?? '');
  }, [existing.data]);

  function selectExercise(id: string) {
    setExerciseId(id);
    const option = exercises.data?.find((item) => item.id === id);
    if (option) {
      setSets(String(option.defaultSets));
      setRepetitions(String(option.defaultRepetitions));
    }
  }

  async function handleSave() {
    if (inFlight.current || !patientId) return;
    const values: PrescriptionValues = {
      sets: toInt(sets),
      repetitions: toInt(repetitions),
      frequency,
      instructions: instructions.trim() ? instructions : null,
    };
    if (!isReplace && !exerciseId) return setError('Please choose an exercise.');
    const validation = validatePrescription(values);
    if (validation) return setError(validation);

    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const result =
        isReplace && assignmentId
          ? await replacePrescription(assignmentId, values)
          : await createPrescription({ patientId, exerciseId: exerciseId ?? '', ...values });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.back();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const form = (
    <>
      <View style={styles.row}>
        <View style={styles.flex}>
          <AppTextInput label="Sets" value={sets} onChangeText={setSets} keyboardType="number-pad" maxLength={2} editable={!saving} />
        </View>
        <View style={styles.flex}>
          <AppTextInput
            label="Repetitions"
            value={repetitions}
            onChangeText={setRepetitions}
            keyboardType="number-pad"
            maxLength={3}
            editable={!saving}
          />
        </View>
      </View>
      <AppTextInput
        label="Frequency"
        value={frequency}
        onChangeText={setFrequency}
        maxLength={PRESCRIPTION_LIMITS.maxFrequency}
        editable={!saving}
      />
      <FilterChips
        options={FREQUENCY_PRESETS}
        value={FREQUENCY_PRESETS.find((preset) => preset.value === frequency)?.value ?? ('' as 'Daily')}
        onChange={setFrequency}
      />
      <AppTextInput
        label="Instructions for the patient (optional)"
        value={instructions}
        onChangeText={setInstructions}
        multiline
        textAlignVertical="top"
        maxLength={PRESCRIPTION_LIMITS.maxInstructions}
        editable={!saving}
        style={styles.textArea}
      />
      {error ? <Text style={errorTextStyle}>{error}</Text> : null}
      <PrimaryButton label={isReplace ? 'Save changes' : 'Assign Exercise'} onPress={handleSave} loading={saving} />
    </>
  );

  if (isReplace) {
    return (
      <ScreenContainer edges={['bottom']}>
        <ResourceState {...existing} onRetry={existing.reload}>
          {(current) =>
            !current || !current.isActive || !current.prescribedByMe ? (
              <EmptyState title="Cannot edit" message="You can only edit your own active prescriptions." />
            ) : (
              <View style={styles.sections}>
                <Card tone="soft">
                  <View style={styles.row}>
                    <ExerciseThumbnail code={current.exercise?.code} name={current.exercise?.name} size={64} />
                    <Text style={[typography.heading, styles.flex]}>{current.exercise?.name ?? 'Exercise'}</Text>
                  </View>
                </Card>
                <InfoNote message="Saving keeps the current prescription as history and creates a new one with these values." />
                {form}
              </View>
            )
          }
        </ResourceState>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={['bottom']}>
      <SectionHeader title="Choose an exercise" />
      <ResourceState {...exercises} onRetry={exercises.reload}>
        {(list) => (
          <View style={styles.sections}>
            {list.map((option) => {
              const selected = option.id === exerciseId;
              return (
                <Card
                  key={option.id}
                  onPress={() => selectExercise(option.id)}
                  accessibilityLabel={`${option.name}${selected ? ', selected' : ''}`}
                  style={selected && styles.selected}
                >
                  <View style={styles.row}>
                    <ExerciseThumbnail code={option.code} name={option.name} size={56} />
                    <View style={styles.flex}>
                      <Text style={typography.subheading}>{option.name}</Text>
                      <Text style={typography.caption} numberOfLines={2}>
                        {option.description}
                      </Text>
                    </View>
                  </View>
                </Card>
              );
            })}
          </View>
        )}
      </ResourceState>
      <SectionHeader title="Prescription" />
      {form}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  sections: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  selected: { borderColor: colors.primary, borderWidth: 2 },
  textArea: { minHeight: 110, paddingTop: spacing.md },
});
