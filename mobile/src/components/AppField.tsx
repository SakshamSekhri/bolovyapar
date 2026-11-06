import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { colors, radius, spacing, type } from '../theme/tokens';

type Props = TextInputProps & { label: string; hint?: string };

export function AppField({ label, hint, style, ...props }: Props) {
  return (
    <View style={styles.wrapper}>
      <Text style={styles.label}>{label}</Text>
      <TextInput accessibilityLabel={label} autoCapitalize="none" autoCorrect={false} placeholderTextColor={colors.muted} style={[styles.input, style]} {...props} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
  label: { color: colors.muted, fontSize: type.caption, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm,
    backgroundColor: '#FAFCF9', paddingHorizontal: spacing.lg, color: colors.ink, fontSize: type.body },
  hint: { color: colors.muted, fontSize: type.caption, lineHeight: 18 }
});
