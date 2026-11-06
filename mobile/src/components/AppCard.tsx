import { StyleSheet, View, type ViewProps } from 'react-native';
import { colors, radius, spacing } from '../theme/tokens';

export function AppCard({ children, style, ...props }: ViewProps) {
  return <View style={[styles.card, style]} {...props}>{children}</View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.xl, shadowColor: '#133027', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.04,
    shadowRadius: 24, elevation: 1 }
});
