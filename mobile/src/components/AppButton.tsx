import { Pressable, StyleSheet, Text, type PressableProps } from 'react-native';
import { AppIcon, type AppIconName } from './AppIcon';
import { colors, radius, spacing, type } from '../theme/tokens';

type Props = Pick<PressableProps, 'onPress' | 'disabled' | 'accessibilityLabel'> & {
  title: string;
  variant?: 'primary' | 'secondary';
  icon?: AppIconName;
};

export function AppButton({ title, variant = 'primary', icon, disabled, onPress, accessibilityLabel }: Props) {
  const secondary = variant === 'secondary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.base, secondary ? styles.secondary : styles.primary, (pressed || disabled) && styles.dimmed]}
    >
      {icon ? <AppIcon name={icon} size={17} color={secondary ? colors.primaryDark : colors.surface} /> : null}
      <Text style={[styles.label, secondary ? styles.secondaryLabel : styles.primaryLabel]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 46, borderRadius: radius.sm, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: spacing.sm },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  dimmed: { opacity: 0.65 },
  label: { fontSize: type.label, fontWeight: '800', textAlign: 'center' },
  primaryLabel: { color: colors.surface },
  secondaryLabel: { color: colors.primaryDark }
});
